/** Unit and fakeDB integration tests for lib/data/feed.ts. */
import assert from "node:assert/strict";
import { cursorOf, EXCERPT_CHARS, excerptOf, feedCounts, getFeed, getFeedItem, getOriginalText, toFeedItem } from "./feed";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});
const filingRow = {
  kind: "f" as const, ref: "0000320193-26-000018", at: "2026-11-21T12:00:00.000Z",
  at_exact: "2026-11-21T12:00:00.000000Z", cik: "320193", ticker: "AAPL", company: "Apple Inc.",
  listed: true, form: "10-Q", items: ["2.02"], category: "earnings", release_title: null,
  original_url: "https://www.sec.gov/Archives/test", source_key: "sec", source_name: "SEC.gov",
  can_summarize: true, s_kind: null, s_headline: null, s_one: null, s_bullets: null,
};

async function main() {
  console.log("data feed unit tests");

  await test("toFeedItem maps filings and cursors into public feed items", () => {
    const item = toFeedItem(filingRow);
    assert.equal(item.id, "f:0000320193-26-000018");
    assert.equal(item.kind, "filing");
    assert.equal(item.category, "earnings");
    assert.equal(item.publishedAt, "2026-11-21T12:00:00.000Z");
    assert.equal(cursorOf(item), filingRow.at_exact + "|f|" + filingRow.ref);
  });

  await test("toFeedItem keeps the filing fallback and maps an AI summary with no headline", () => {
    const item = toFeedItem({
      ...filingRow, category: "bogus", s_kind: "ai", s_headline: "", s_one: " Revenue grew ",
      s_bullets: ["Strong quarter"],
    });
    assert.equal(item.category, "news");
    assert.equal(item.headline, "Quarterly report filed");
    assert.deepEqual(item.summary, { kind: "ai", oneSentence: "Revenue grew", bullets: ["Strong quarter"] });
  });

  await test("a legacy AI headline remains summary text, not the news title", () => {
    const item = toFeedItem({
      ...filingRow, kind: "n", form: null, release_title: "Company issues quarterly update",
      s_kind: "ai", s_headline: "Sales rose", s_bullets: ["Strong quarter"],
    });
    assert.equal(item.headline, "Company issues quarterly update");
    assert.deepEqual(item.summary, { kind: "ai", oneSentence: "Sales rose", bullets: ["Strong quarter"] });
  });

  await test("non-AI insider summaries keep their rule-based headline", () => {
    const item = toFeedItem({
      ...filingRow, form: "4", category: "insider", s_kind: "rule", s_headline: "Director bought shares",
    });
    assert.equal(item.headline, "Director bought shares");
  });

  await test("getFeed returns a mapped page and clamps limits", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /with base as/);
      assert.ok(values.every((value) => value !== undefined));
      return result([filingRow]);
    });
    const page = await getFeed(db, { limit: 999 });
    assert.equal(page.items[0].id, "f:0000320193-26-000018");
  });

  await test("excerptOf cuts a long text at the end of a word and marks it", () => {
    assert.equal(excerptOf("  "), null);
    assert.equal(excerptOf(" Short release. "), "Short release.");
    const excerpt = excerptOf(`${"word ".repeat(200)}`);
    assert.ok(excerpt && excerpt.length <= EXCERPT_CHARS + 1);
    assert.match(excerpt ?? "", /word…$/);
    // What the database returns when the text was cut right after a word: one character more than the limit, a space.
    assert.match(excerptOf(`${"x".repeat(EXCERPT_CHARS - 4)} end `) ?? "", /x…$/);
  });

  await test("getFeed reads excerpts only on request, and only for releases without a summary", async () => {
    const release = {
      ...filingRow, kind: "n" as const, form: null, items: null, category: "press", release_title: "Company update",
      source_key: "benzinga", source_name: "Benzinga",
    };
    const rows = [
      { ...release, ref: "7", at_exact: "2026-11-21T12:00:03.000000Z" },
      { ...release, ref: "8", at_exact: "2026-11-21T12:00:02.000000Z", s_kind: "ai", s_one: "Sales rose." },
      { ...filingRow, at_exact: "2026-11-21T12:00:01.000000Z" },
    ];
    const queries: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      queries.push({ sql, values });
      return /left\(n\.body_text/.test(sql) ? result([{ id: "7", opening: " The company said sales rose. " }]) : result(rows);
    });

    assert.deepEqual((await getFeed(db)).items.map((item) => item.excerpt), [null, null, null]);
    assert.equal(queries.length, 1);

    const page = await getFeed(db, { excerpts: true });
    assert.deepEqual(page.items.map((item) => item.excerpt), ["The company said sales rose.", null, null]);
    assert.match(queries[2].sql, /src\.can_store_body/);
    assert.deepEqual(queries[2].values, [["7"], EXCERPT_CHARS + 1]);
  });

  await test("getFeed still returns the page when the excerpts cannot be read", async () => {
    const release = { ...filingRow, kind: "n" as const, ref: "7", form: null, items: null, category: "press", release_title: "Company update" };
    const db = fakeDb(async (sql) => {
      if (/left\(n\.body_text/.test(sql)) throw new Error("connection lost");
      return result([release]);
    });
    const errors = console.error;
    console.error = () => {};
    try {
      const page = await getFeed(db, { excerpts: true });
      assert.deepEqual(page.items.map((item) => [item.id, item.excerpt]), [["n:7", null]]);
    } finally {
      console.error = errors;
    }
  });

  await test("getFeedItem validates filing and release ids", async () => {
    const db = fakeDb(async (sql) => {
      assert.match(sql, /public\.filings/);
      return result([filingRow]);
    });
    assert.equal(await getFeedItem(db, "bad"), null);
    assert.equal((await getFeedItem(db, "f:0000320193-26-000018"))?.ticker, "AAPL");
  });

  await test("feedCounts aggregates categories and numeric totals", async () => {
    const db = fakeDb(async (_sql, values) => {
      assert.equal(values[0], "2026-11-20T12:00:00.000Z");
      return result([{ category: "earnings", n: "3" }, { category: "press", n: "2" }]);
    });
    const counts = await feedCounts(db, new Date("2026-11-20T12:00:00Z"));
    assert.equal(counts.all, 5);
    assert.equal(counts.earnings, 3);
    assert.equal(counts.press, 2);
  });

  await test("getOriginalText only returns stored non-empty text", async () => {
    let call = 0;
    const db = fakeDb(async () => {
      call++;
      return call === 1
        ? result([{ body_text: "  Public release text  ", url: "https://www.sec.gov/exhibit" }])
        : result([{ body_text: "  ", url: "https://www.sec.gov/exhibit" }]);
    });
    assert.deepEqual(await getOriginalText(db, "f:0000320193-26-000018"), {
      text: "Public release text", exhibitUrl: "https://www.sec.gov/exhibit",
    });
    assert.equal(await getOriginalText(db, "f:0000320193-26-000018"), null);
  });

  if (!finish("data feed unit tests")) process.exit(1);
}

main();
