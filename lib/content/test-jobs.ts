import assert from "node:assert/strict";
import { OpenRouter } from "@openrouter/agent";
import type { ContentEvidence, ContentSummary, SocialDrafts } from "../data/content";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { processContentGeneration } from "./jobs";

const id = "550e8400-e29b-41d4-a716-446655440000";
const token = "550e8400-e29b-41d4-a716-446655440001";
const summary: ContentSummary = { headline: "Sales grew", points: [{ text: "Sales grew 6%.", sourceIds: ["n:1"] }], gaps: [] };
const evidence: ContentEvidence[] = [{
  id: "n:1", title: "Sales report", url: "https://example.com/report", source: "Example",
  publishedAt: "2026-12-05T05:30:00Z", hasText: true, hasSummary: false,
  text: "Sales grew 6%.", textKind: "original", shortened: false,
}];
const social: SocialDrafts = {
  x: { text: "Sales grew. AI-generated. Can contain mistakes.", sourceIds: ["n:1"] },
  reddit: { title: "Sales", body: "Sales grew. AI-generated. Can contain mistakes.", sourceIds: ["n:1"] },
};
const result = (rows: Record<string, unknown>[] = []) => ({ command: "UPDATE", rowCount: rows.length, oid: 0, fields: [], rows });
const provider = () => ({ model: "test", client: new OpenRouter({ apiKey: "test" }) });
const claimed = (stage: "summary" | "social") => ({
  id, revision: 3, generation_token: token, generation_stage: stage,
  range_start: new Date("2026-12-05T05:00:00Z"), range_end: new Date("2026-12-05T06:00:00Z"),
  instructions: "Focus on sales.", summary_data: stage === "social" ? summary : null, evidence: stage === "social" ? evidence : null,
});

async function main() {
  await test("summary job saves evidence and source metadata with a guarded claim", async () => {
    let completed = false;
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("interval '5 minutes'")) return result();
      if (sql.includes("for update skip locked")) return result([claimed("summary")]);
      assert.match(sql, /revision = \$2 and generation_token = \$3 and generation_status = 'working'/);
      assert.deepEqual(values.slice(0, 3), [id, 3, token]);
      assert.equal(values[3], "Sales grew\n- Sales grew 6%. [n:1]");
      assert.deepEqual(JSON.parse(String(values[4])), summary);
      assert.deepEqual(JSON.parse(String(values[5])), evidence);
      const sources = JSON.parse(String(values[6]));
      assert.equal(sources[0].url, evidence[0].url);
      assert.equal(sources[0].text, undefined);
      completed = true;
      return result([{}]);
    });
    await processContentGeneration(db, {
      provider,
      summary: async (_db, period, options) => {
        assert.deepEqual(period, { start: "2026-12-05T05:00:00.000Z", end: "2026-12-05T06:00:00.000Z" });
        assert.equal(options.instructions, "Focus on sales.");
        return { period, summary, evidence };
      },
      social: async () => { throw new Error("Social must not run before approval."); },
    });
    assert.equal(completed, true);
  });

  await test("social job uses stored approved summary and saves editable drafts", async () => {
    let completed = false;
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("interval '5 minutes'")) return result();
      if (sql.includes("for update skip locked")) return result([claimed("social")]);
      if (sql.includes("with articles as")) {
        assert.deepEqual(values[2], ["n:1"]);
        return result(evidence);
      }
      assert.match(sql, /revision = \$2 and generation_token = \$3 and generation_status = 'working'/);
      assert.deepEqual(values.slice(0, 3), [id, 3, token]);
      assert.deepEqual(JSON.parse(String(values[3])), social);
      assert.deepEqual(JSON.parse(String(values[4])), { x: social.x.text, redditTitle: social.reddit.title, redditBody: social.reddit.body });
      completed = true;
      return result([{}]);
    });
    await processContentGeneration(db, {
      provider,
      social: async (actualSummary, actualEvidence, options) => {
        assert.deepEqual(actualSummary, summary);
        assert.deepEqual(actualEvidence, evidence);
        assert.equal(options.instructions, "Focus on sales.");
        return social;
      },
    });
    assert.equal(completed, true);
  });

  await test("social generation fails if a cited source is no longer permitted", async () => {
    let failed = false;
    const db = fakeDb(async (sql) => {
      if (sql.includes("interval '5 minutes'") || sql.includes("with articles as")) return result();
      if (sql.includes("for update skip locked")) return result([claimed("social")]);
      assert.match(sql, /generation_status = 'failed'/);
      failed = true;
      return result([{}]);
    });
    await processContentGeneration(db, {
      provider,
      social: async () => { throw new Error("Agent must not run with revoked sources"); },
    });
    assert.equal(failed, true);
  });

  await test("failed jobs expose failure without writing generated content", async () => {
    let failed = false;
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("interval '5 minutes'")) return result();
      if (sql.includes("for update skip locked")) return result([claimed("summary")]);
      assert.match(sql, /generation_status = 'failed'/);
      assert.match(sql, /revision = \$2 and generation_token = \$3 and generation_status = 'working'/);
      assert.deepEqual(values, [id, 3, token]);
      failed = true;
      return result([{}]);
    });
    await processContentGeneration(db, { provider, summary: async () => { throw new Error("No permitted evidence"); } });
    assert.equal(failed, true);
  });

  await test("an empty queue does not call the provider", async () => {
    const db = fakeDb(async () => result());
    assert.equal(await processContentGeneration(db, { provider: () => { throw new Error("Unexpected provider call"); } }), false);
  });

  await test("a lost claim discards the result and reports it", async () => {
    const db = fakeDb(async (sql) => sql.includes("for update skip locked") ? result([claimed("summary")]) : result());
    const original = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...args) => { warnings.push(...args); };
    try {
      await processContentGeneration(db, {
        provider,
        summary: async (_db, period) => ({ period, summary, evidence }),
      });
    } finally {
      console.warn = original;
    }
    assert.match(String(warnings[0]), /discarded stale summary result/);
  });

  if (!finish("admin content generation jobs")) process.exitCode = 1;
}

void main();
