import assert from "node:assert/strict";
import { OpenRouter } from "@openrouter/agent";
import { HTTPClient } from "@openrouter/sdk/lib/http";
import { generateArticleXPost, generateSocialDrafts, generateSummaryForPeriod } from "./agents";
import { summaryTools } from "./tools";
import { DRAFT_LIMITS } from "./constants";
import type { ContentEvidence } from "../data/content";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";

const end = new Date("2026-12-05T06:00:00Z");
const period = { start: "2026-12-05T05:00:00.000Z", end: end.toISOString() };
const article: ContentEvidence = {
  id: "n:1", title: "Company reports sales", url: "https://www.sec.gov/Archives/example",
  source: "SEC.gov", publishedAt: "2026-12-05T05:30:00Z",
  hasText: true, hasSummary: false, text: "Sales grew 6%.", textKind: "original", shortened: false,
};
const summary = { headline: "Company sales grew", points: [{ text: "Sales grew 6%.", sourceIds: ["n:1"] }], gaps: [] };
const drafts = {
  x: { text: "Company reports sales growth. AI-generated. Can contain mistakes.", sourceIds: ["n:1"] },
  reddit: { title: "Company sales update", body: "Sales grew 6%. AI-generated. Can contain mistakes.", sourceIds: ["n:1"] },
};
const rows = (rows: Record<string, unknown>[] = []) => ({ command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows });
type MockResponse = { output: Record<string, unknown>[]; status: "completed" | "incomplete" };
function response(content: string, status: MockResponse["status"] = "completed"): MockResponse {
  return { status, output: [{ type: "message", id: "msg", role: "assistant", status: "completed",
    content: [{ type: "output_text", text: content, annotations: [] }] }] };
}
const final = (value: unknown) => response(JSON.stringify(value));
const calls = (...tools: [string, unknown][]): MockResponse => ({
  status: "completed",
  output: tools.map(([name, args], index) => ({
    id: `item-${index}`, call_id: `call-${index}`, type: "function_call", name, arguments: JSON.stringify(args), status: "completed",
  })),
});

function fixture(outputs: MockResponse[], expectedPeriod = { start: "2026-12-05T05:00:00.000Z", end: end.toISOString() }) {
  const requests: Record<string, unknown>[] = [];
  const db = fakeDb(async (sql, values) => {
    assert.deepEqual(values.slice(0, 2), [expectedPeriod.start, expectedPeriod.end]);
    assert.match(sql, /^\s*with\b/i);
    assert.match(sql, /src.enabled and src.can_store_body and src.can_summarize/);
    assert.match(sql, /n.published_at >= \$1::timestamptz and n.published_at < \$2::timestamptz/);
    assert.match(sql, /f.accepted_at >= \$1::timestamptz and f.accepted_at < \$2::timestamptz/);
    if (sql.includes("id = any($3::text[])")) {
      assert.deepEqual(values[2], ["n:1"]);
      return rows([article]);
    }
    return rows([article]);
  });
  const client = new OpenRouter({ apiKey: "test", retryConfig: { strategy: "none" },
    httpClient: new HTTPClient({ fetcher: async (input) => {
    assert.ok(input instanceof Request);
    const request = await input.json();
    requests.push(request);
    assert.equal(request.max_output_tokens, 4000);
    assert.equal(request.text.format.type, "json_schema");
    const output = outputs.shift();
    assert.ok(output, "Unexpected model call");
    const response = {
      id: "mock", object: "response", created_at: 0, completed_at: 0, model: "mock-model",
      status: output.status, output: output.output, error: null,
      incomplete_details: output.status === "incomplete" ? { reason: "max_output_tokens" } : null,
      instructions: null, metadata: null, parallel_tool_calls: true, temperature: null, top_p: null,
      frequency_penalty: null, presence_penalty: null, tool_choice: "auto", tools: [],
    };
    const events: Record<string, unknown>[] = output.output.map((item, index) => ({
      type: "response.output_item.done", sequence_number: index, output_index: index, item,
    }));
    events.push({ type: "response.completed", sequence_number: events.length, response });
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } });
  } }) });
  return { db, requests, options: { model: "mock-model", client, end } };
}

async function generateBoth(db: Parameters<typeof generateSummaryForPeriod>[0], options: Parameters<typeof generateSummaryForPeriod>[2], requestedPeriod = period) {
  const generated = await generateSummaryForPeriod(db, requestedPeriod, options);
  const drafts = await generateSocialDrafts(generated.summary, generated.evidence, options);
  return { period: generated.period, summary: generated.summary, evidence: generated.evidence, drafts };
}

const summaryRead = () => calls(["searchArticles", { offset: 0 }], ["getArticles", { ids: ["n:1"] }]);
const socialRead = () => calls(["getGeneratedSummary", {}], ["getSummaryEvidence", {}]);

async function main() {
  await test("article X agent requires evidence and rejects invalid output", async () => {
    const item = { id: "n:1", headline: "Company reports sales", summary: "Sales grew 6%." };
    const read = () => calls(["getArticle", {}]);
    const f = fixture([read(), final({ text: "Sales grew 6%. What changed?", sourceIds: ["n:1"] })]);
    assert.equal(await generateArticleXPost(item, f.options), "Sales grew 6%. What changed?");
    assert.deepEqual(f.requests[0].tool_choice, { type: "function", name: "getArticle" });
    for (const result of [
      { text: "a".repeat(281), sourceIds: ["n:1"] },
      { text: "Read example.com", sourceIds: ["n:1"] },
      { text: "What changed?", sourceIds: ["n:2"] },
    ]) {
      const invalid = fixture([read(), final(result)]);
      await assert.rejects(generateArticleXPost(item, invalid.options));
    }
  });

  await test("generates both outputs without writing to the database", async () => {
    const f = fixture([summaryRead(), final(summary), socialRead(), final(drafts)]);
    const result = await generateBoth(f.db, f.options);
    assert.deepEqual(Object.keys(result), ["period", "summary", "evidence", "drafts"]);
    assert.deepEqual(result.summary, summary);
    assert.deepEqual(result.drafts, drafts);
  });

  await test("model requests require search, evidence, and the social summary", async () => {
    const f = fixture([
      calls(["searchArticles", { offset: 0 }]), calls(["getArticles", { ids: ["n:1"] }]), final(summary),
      calls(["getGeneratedSummary", {}]), calls(["getSummaryEvidence", {}]), final(drafts),
    ]);
    await generateBoth(f.db, f.options);
    assert.deepEqual(f.requests.map((request) => request.tool_choice), [
      { type: "function", name: "searchArticles" },
      { type: "allowed_tools", mode: "required", tools: [
        { type: "function", name: "getArticles" }, { type: "function", name: "getExistingSummaries" },
      ] },
      "auto",
      { type: "function", name: "getGeneratedSummary" },
      "auto",
      "auto",
    ]);
  });

  await test("empty evidence reads permit another search or evidence read before final output", async () => {
    const f = fixture([
      calls(["searchArticles", { offset: 0 }]), calls(["getArticles", { ids: ["n:1"] }]),
      calls(["getExistingSummaries", { ids: ["n:1"] }]), final(summary), socialRead(), final(drafts),
    ]);
    const db = fakeDb(async (sql) => sql.includes("left(body") ? rows() : rows([article]));
    const result = await generateBoth(db, f.options);
    assert.equal(result.evidence[0].textKind, "existing_summary");
    assert.deepEqual(f.requests[2].tool_choice, { type: "allowed_tools", mode: "required", tools: [
      { type: "function", name: "searchArticles" }, { type: "function", name: "getArticles" },
      { type: "function", name: "getExistingSummaries" },
    ] });
  });

  await test("both agents use only their scoped tools and pass summary evidence in memory", async () => {
    const f = fixture([summaryRead(), final(summary), socialRead(), final(drafts)]);
    const result = await generateBoth(f.db, f.options);
    assert.deepEqual(result.summary, summary);
    assert.deepEqual(result.drafts, drafts);
  });

  await test("separate stages preserve approved evidence and optional instructions", async () => {
    const first = fixture([summaryRead(), final(summary)]);
    const period = { start: "2026-12-05T05:00:00.000Z", end: end.toISOString() };
    const generated = await generateSummaryForPeriod(first.db, period, { ...first.options, instructions: "Focus on sales." });
    assert.deepEqual(generated.summary, summary);
    assert.equal(first.requests.length, 2);
    assert.match(JSON.stringify(first.requests[0]), /Focus on sales/);
    const second = fixture([socialRead(), final(drafts)]);
    assert.deepEqual(await generateSocialDrafts(generated.summary, generated.evidence, {
      ...second.options, instructions: "Focus on sales.",
    }), drafts);
    assert.match(JSON.stringify(second.requests[0]), /Focus on sales/);
    await assert.rejects(generateSocialDrafts(summary, [], second.options), /missing its cited evidence/);
  });

  await test("social agent receives and is held to draft length limits", async () => {
    const f = fixture([socialRead(), final(drafts)]);
    await generateSocialDrafts(summary, [article], f.options);
    const instructions = JSON.stringify(f.requests[0]);
    assert.ok(instructions.includes(`X text at most ${DRAFT_LIMITS.x} characters`));
    assert.ok(instructions.includes(`Reddit title at most ${DRAFT_LIMITS.redditTitle} characters`));
    assert.ok(instructions.includes(`Reddit body at most ${DRAFT_LIMITS.generatedRedditBody} characters`));

    for (const reddit of [
      { ...drafts.reddit, title: "t".repeat(DRAFT_LIMITS.redditTitle + 1) },
      { ...drafts.reddit, body: "b".repeat(DRAFT_LIMITS.generatedRedditBody + 1) },
    ]) {
      const invalid = fixture([socialRead(), final({ ...drafts, reddit })]);
      await assert.rejects(generateSocialDrafts(summary, [article], invalid.options));
    }
  });

  await test("unread citations and headline-only output are rejected", async () => {
    for (const outputs of [
      [final(summary)],
      [summaryRead(), final({ ...summary, points: [{ text: "Invented.", sourceIds: ["n:999"] }] })],
    ]) {
      const f = fixture(outputs);
      await assert.rejects(generateBoth(f.db, f.options), /required evidence tools|missing or unread/);
    }
  });

  await test("social generation failures are surfaced without persisting partial results", async () => {
    const f = fixture([summaryRead(), final(summary), response("cut off", "incomplete")]);
    await assert.rejects(generateBoth(f.db, f.options), /incomplete/);
  });

  await test("X weighted limits and social citations are validated", async () => {
    const disclosure = "AI-generated. Can contain mistakes.";
    for (const badX of [
      { text: "a".repeat(281), sourceIds: ["n:1"] },
      { text: `${"a".repeat(222)} https://x.co ${disclosure}`, sourceIds: ["n:1"] },
      { text: disclosure, sourceIds: ["n:999"] },
      { text: "Missing disclosure", sourceIds: ["n:1"] },
    ]) {
      const f = fixture([summaryRead(), final(summary), socialRead(), final({ ...drafts, x: badX })]);
      await assert.rejects(generateBoth(f.db, f.options));
    }
    const exact = fixture([summaryRead(), final(summary), socialRead(),
        final({ ...drafts, x: { ...drafts.x, text: "a".repeat(DRAFT_LIMITS.x - disclosure.length - 1) + " " + disclosure } })]);
      assert.equal((await generateBoth(exact.db, exact.options)).drafts.x.text.length, DRAFT_LIMITS.x);
  });

  await test("social agent cannot skip the summary or call Agent 1's database tools", async () => {
    for (const output of [final(drafts), calls(["getArticles", { ids: ["n:1"] }])]) {
      const f = fixture([summaryRead(), final(summary), output]);
      await assert.rejects(generateBoth(f.db, f.options), /required evidence tools|incomplete|unresolved tool calls/);
    }
  });

  await test("social evidence is optional after reading the summary", async () => {
    const f = fixture([summaryRead(), final(summary), calls(["getGeneratedSummary", {}]), final(drafts)]);
    assert.deepEqual((await generateBoth(f.db, f.options)).drafts, drafts);
  });

  await test("tool loops, invalid input and cancellation stop explicitly", async () => {
    const f = fixture(Array.from({ length: 6 }, () => calls(["searchArticles", { offset: 0 }])));
    await assert.rejects(generateBoth(f.db, f.options), /retrieval-round limit.*No permitted source text/);
    assert.equal(f.requests.length, 5);
    const atLimit = fixture([
      summaryRead(), ...Array.from({ length: 4 }, () => calls(["searchArticles", { offset: 0 }])),
      final(summary), socialRead(), final(drafts),
    ]);
    assert.deepEqual((await generateBoth(atLimit.db, atLimit.options)).drafts, drafts);
    assert.equal(atLimit.requests[5].tool_choice, "none");
    const controller = new AbortController();
    controller.abort(new Error("Cancelled"));
    await assert.rejects(generateBoth(f.db, { ...f.options, signal: controller.signal }), /Cancelled/);
    const retrieval = summaryTools(f.db, period);
    const extraArgs = { ids: ["n:1"], sql: "select * from users" };
    await assert.rejects(async () => retrieval.tools[0].function.execute({ offset: -1 }), /offset/);
    await assert.rejects(async () => retrieval.tools[1].function.execute(extraArgs), /no other arguments/);
    const tooMany = fixture([calls(...Array.from({ length: 13 }, () => ["searchArticles", { offset: 0 }] as [string, unknown]))]);
    await assert.rejects(generateBoth(tooMany.db, tooMany.options), /12-tool-call limit/);
  });

  await test("pagination reserves a schema-constrained final turn after five retrieval rounds", async () => {
    const f = fixture([
      calls(["searchArticles", { offset: 0 }]), calls(["getArticles", { ids: ["n:1"] }]),
      ...[20, 40, 60].map((offset) => calls(["searchArticles", { offset }])),
      final(summary),
    ]);
    const result = await generateSummaryForPeriod(f.db, period, f.options);
    assert.deepEqual(result.summary, summary);
    assert.equal(f.requests.length, 6);
    assert.equal(f.requests[4].tool_choice, "auto");
    assert.equal(f.requests[5].tool_choice, "none");
    assert.deepEqual(f.requests[5].text, f.requests[0].text);
  });

  await test("empty evidence at the retrieval limit fails before requesting a final answer", async () => {
    const f = fixture([
      calls(["searchArticles", { offset: 0 }]), calls(["getArticles", { ids: ["n:1"] }]),
      ...[20, 40, 60].map((offset) => calls(["searchArticles", { offset }])),
    ]);
    const db = fakeDb(async (sql) => sql.includes("left(body") ? rows() : rows([article]));
    await assert.rejects(generateSummaryForPeriod(db, period, f.options), (error: Error) => {
      assert.match(error.message, /retrieval-round limit.*No permitted source text/);
      assert.match(error.message, /"completedToolRounds":5,"executedToolCalls":5,"retrievedEvidenceCount":0/);
      assert.match(error.message, /"retrievalLimitReached":true/);
      return true;
    });
    assert.equal(f.requests.length, 5);
  });

  await test("tools emitted despite final-only choice are not executed and have actionable diagnostics", async () => {
    const f = fixture([
      summaryRead(), ...[20, 40, 60, 80].map((offset) => calls(["searchArticles", { offset }])),
      calls(["searchArticles", { offset: 100 }]),
    ]);
    await assert.rejects(generateSummaryForPeriod(f.db, period, f.options), (error: Error) => {
      assert.match(error.message, /unresolved tool calls after the retrieval-round limit/);
      assert.match(error.message, /"completedToolRounds":5,"executedToolCalls":6,"retrievedEvidenceCount":1/);
      assert.match(error.message, /"pendingTools":\["searchArticles"\],"retrievalLimitReached":true/);
      return true;
    });
    assert.equal(f.requests.length, 6);
    assert.equal(f.requests[5].tool_choice, "none");
  });

  await test("SDK tool validation and execution failures stop without returning results", async () => {
    for (const output of [
      calls(["searchArticles", { offset: -1 }]),
      calls(["getArticles", { ids: ["n:1"], extra: true }]),
      calls(["getArticles", { ids: ["invalid"] }]),
    ]) {
      const f = fixture([output]);
      await assert.rejects(generateBoth(f.db, f.options), (error: Error) => {
        assert.doesNotMatch(error.message, /Unexpected model call/);
        return true;
      });
    }
    const f = fixture([calls(["searchArticles", { offset: 0 }])]);
    const db = fakeDb(async () => { throw new Error("Database unavailable"); });
    await assert.rejects(generateBoth(db, f.options), /Database unavailable/);
  });

  await test("incomplete tool-call responses do not produce content", async () => {
    const f = fixture([{ ...summaryRead(), status: "incomplete" }, final(summary), socialRead(), final(drafts)]);
    await assert.rejects(generateBoth(f.db, f.options), /incomplete/);
  });

  await test("retrieved-context budget is enforced across SDK tool calls", async () => {
    const f = fixture([calls(["searchArticles", { offset: 0 }],
      ...Array.from({ length: 4 }, () => ["getArticles", { ids: ["n:1"] }] as [string, unknown]))]);
    const db = fakeDb(async () => rows([{ ...article, text: "x".repeat(70_000) }]));
    await assert.rejects(generateBoth(db, f.options), /retrieved-context budget/);
  });

  await test("final output without successfully read evidence is rejected", async () => {
    const f = fixture([calls(["searchArticles", { offset: 0 }]), calls(["getArticles", { ids: ["n:1"] }]), final(summary)]);
    const db = fakeDb(async (sql) => sql.includes("left(body") ? rows() : rows([article]));
    await assert.rejects(generateBoth(db, f.options), /No permitted source text/);
  });

  await test("missing original text is reported and existing summaries are marked as secondary evidence", async () => {
    const db = fakeDb(async (sql) => sql.includes("left(body") ? rows() : rows([{ ...article, hasText: false, hasSummary: true }]));
    const retrieval = summaryTools(db, period);
    assert.deepEqual(await retrieval.tools[1].function.execute({ ids: ["n:1"] }), { articles: [], unavailableIds: ["n:1"] });
    await retrieval.tools[2].function.execute({ ids: ["n:1"] });
    assert.equal(retrieval.evidence.get("n:1")?.textKind, "existing_summary");
  });

  await test("retrieval pagination and evidence bounds are enforced", async () => {
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("limit 21")) {
        assert.equal(values[2], 200);
        return rows(Array.from({ length: 21 }, (_, i) => ({ ...article, id: `n:${i + 1}` })));
      }
      const ids = values[2];
      assert.ok(Array.isArray(ids));
      assert.match(sql, /left\(body, 8000\)/);
      return rows(ids.map((id) => ({ ...article, id, text: "t".repeat(8000), shortened: true })));
    });
    const retrieval = summaryTools(db, period);
    const page = await retrieval.tools[0].function.execute({ offset: 200 });
    assert.equal((page as { articles: unknown[] }).articles.length, 20);
    assert.equal((page as { searchLimitReached: boolean }).searchLimitReached, true);
    for (let i = 0; i < 4; i++) {
      await retrieval.tools[1].function.execute({ ids: Array.from({ length: 5 }, (_, j) => `n:${i * 5 + j + 1}`) });
    }
    assert.equal(retrieval.evidence.size, 20);
    assert.equal(retrieval.evidence.get("n:1")?.shortened, true);
    await assert.rejects(async () => retrieval.tools[1].function.execute({ ids: ["n:21"] }), /20-source evidence limit/);
  });

  if (!finish("News Studio agent tests")) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error("News Studio tests failed:", error);
  process.exitCode = 1;
});
