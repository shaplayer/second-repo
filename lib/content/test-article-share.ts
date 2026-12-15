import assert from "node:assert/strict";
import { OpenRouter } from "@openrouter/agent";
import { Pool } from "pg";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { requestArticleXDraft } from "./article-share";

const id = "n:123";
const rows = (items: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: items.length, oid: 0, fields: [], rows: items,
});

function fixture() {
  let title = "Company reports sales";
  let permitted = true;
  let claimed = true;
  let limited = false;
  let generate = () => "Sales grew. What changed?";
  let stored: { hash: unknown; draft: unknown } | null = null;
  let calls = 0;
  let unlocked = 0;
  const client = fakeDb(async (sql, values) => {
    if (sql.includes("from public.news n join public.news_sources src")) {
      return rows([{
        kind: "n", ref: "123", at: "2026-12-01T00:00:00Z", at_exact: "2026-12-01T00:00:00Z",
        cik: null, ticker: null, company: "Company", listed: false, form: null, items: null,
        category: "press", release_title: title, original_url: "https://example.com/article",
        source_key: "example", source_name: "Example", can_summarize: true,
        s_kind: null, s_headline: null, s_one: null, s_bullets: null,
      }]);
    }
    if (sql.includes("select exists")) return rows([{ allowed: permitted }]);
    if (sql.includes("select draft from")) return rows(stored && stored.hash === values[1] ? [{ draft: stored.draft }] : []);
    if (sql.includes("pg_try_advisory_lock")) return rows([{ locked: claimed }]);
    if (sql.includes("pg_advisory_unlock")) { unlocked++; return rows([{ pg_advisory_unlock: true }]); }
    if (sql.includes("insert into public.rate_limits")) return rows([{ hits: limited ? 99999 : 1 }]);
    if (sql.includes("insert into public.article_x_drafts")) {
      stored = { hash: values[1], draft: values[2] };
      return rows();
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  Object.defineProperty(client, "release", { value: () => {} });
  const pool = new Pool();
  Object.defineProperty(pool, "connect", { value: async () => client });
  const testClient = new OpenRouter({ apiKey: "test" });
  Object.defineProperty(testClient, "callModel", {
    value: (request: {
      tools?: Array<{
        function: { name: string; execute: (input: Record<string, never>) => unknown | Promise<unknown> };
      }>;
    }) => {
      calls++;
      const text = JSON.stringify({ text: generate(), sourceIds: [id] });
      return {
        getResponse: async () => {
          const articleTool = request.tools?.find(({ function: tool }) => tool.name === "getArticle");
          if (!articleTool) throw new Error("Missing getArticle tool");
          await articleTool.function.execute({});
          return { status: "completed", output: [] };
        },
        getText: async () => text,
      };
    },
  });
  const options = { visitor: "test", provider: () => ({ model: "test", client: testClient }) };
  return {
    pool, options,
    setTitle: (value: string) => { title = value; },
    setGenerate: (value: () => string) => { generate = value; },
    setPermitted: (value: boolean) => { permitted = value; },
    setClaimed: (value: boolean) => { claimed = value; },
    setLimited: (value: boolean) => { limited = value; },
    calls: () => calls,
    unlocked: () => unlocked,
  };
}

async function main() {
  await test("caches each generated post and invalidates it when the article changes", async () => {
    const f = fixture();
    assert.deepEqual(await requestArticleXDraft(f.pool, id, f.options), { status: "ready", text: "Sales grew. What changed?" });
    await requestArticleXDraft(f.pool, id, f.options);
    assert.equal(f.calls(), 1);
    f.setTitle("Company reports new results");
    await requestArticleXDraft(f.pool, id, f.options);
    assert.equal(f.calls(), 2);
    assert.equal(f.unlocked(), 2);
    f.setPermitted(false);
    assert.equal((await requestArticleXDraft(f.pool, id, f.options)).status, "unavailable");
    assert.equal(f.calls(), 2);
  });

  await test("busy and rate-limited requests do not call the model", async () => {
    const f = fixture();
    f.setClaimed(false);
    assert.equal((await requestArticleXDraft(f.pool, id, f.options)).status, "unavailable");
    f.setClaimed(true);
    f.setLimited(true);
    assert.equal((await requestArticleXDraft(f.pool, id, f.options)).status, "unavailable");
    assert.equal(f.calls(), 0);
    assert.equal(f.unlocked(), 1);
  });

  await test("failed or overlong generations release the lock and are not cached", async () => {
    const f = fixture();
    f.setGenerate(() => "x".repeat(280));
    await assert.rejects(requestArticleXDraft(f.pool, id, f.options), /too long/);
    f.setGenerate(() => { throw new Error("provider failed"); });
    await assert.rejects(requestArticleXDraft(f.pool, id, f.options), /provider failed/);
    f.setGenerate(() => "Sales grew. What changed?");
    await requestArticleXDraft(f.pool, id, f.options);
    assert.equal(f.calls(), 3);
    assert.equal(f.unlocked(), 3);
  });

  if (!finish("article X sharing")) process.exit(1);
}

main();
