import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { importBenzingaSqlite, runBenzingaSqlite } from "./benzinga-sqlite";
import { pollBenzingaNews, storeBenzingaNews, type BenzingaItem } from "./benzinga";
import { result } from "./test-support";

const item: BenzingaItem = {
  title: "Company announces a new partnership", url: "https://www.benzinga.com/quote/TEST",
  publishedAt: "2026-11-05T13:00:00.000Z", ticker: "NWBT", tickers: ["NWBT", "HGRD"],
  company: null, usListed: true, sourceItemId: "123", articleId: "123",
  description: "The company announced a partnership to expand its business and provide more services to customers.",
};

async function withLegacyNews(run: (path: string) => Promise<void>): Promise<void> {
  const { DatabaseSync } = await import("node:sqlite");
  const directory = mkdtempSync(join(tmpdir(), "bigstocks-legacy-"));
  const path = join(directory, "legacy.sqlite");
  try {
    const sqlite = new DatabaseSync(path);
    try {
      sqlite.exec(`
        create table news (
          id integer primary key, source text, source_item_id text, cik text, ticker text, url text,
          title text default 'Fixture article', published_at text default '2025-01-02 09:00:00-05:00',
          body_text text
        );
        create table benzinga_articles (article_id text primary key, news_id integer);
        create table news_companies (news_id integer, cik text);
        create table company_tickers (ticker text, cik text);
        insert into news (id, source, ticker, source_item_id, url, body_text) values
          (1, 'other', null, null, 'https://example.test/other', null),
          (2, 'benzinga', 'AAA', '42', 'https://www.benzinga.com/quote/AAA', 'Fixture body'),
          (400, 'benzinga', 'AAA', null, 'https://example.test/400', null),
          (500, 'benzinga', 'AAA', '43', 'https://www.benzinga.com/quote/AAA', null);
        insert into benzinga_articles values ('57', 400), ('58', 400);
        insert into news_companies values (400, '1');
        insert into company_tickers values ('BBB', '1');
      `);
      const add = sqlite.prepare("insert into news (id, source, url) values (?, 'benzinga', ?)");
      for (let n = 2; n < 100; n++) add.run(n * 2, `https://example.test/${n}`);
    } finally {
      sqlite.close();
    }
    await run(path);
  } finally {
    rmSync(path, { force: true });
    rmdirSync(directory);
  }
}

async function main() {
  await test("Benzinga storage supplies all company tickers, identities and permitted body in one transaction", async () => {
    for (const canStore of [false, true]) {
      const queries: string[] = [];
      const db = fakeDb(async (sql, values) => {
        queries.push(sql);
        if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
        if (sql.includes("select can_store_body")) return result([{ can_store_body: canStore }]);
        if (sql.includes("with input as")) {
          const records = JSON.parse(String(values[0]));
          assert.deepEqual(records[0].tickers, ["NWBT", "HGRD"]);
          assert.equal(records[0].source_item_id, "123");
          assert.equal(records[0].article_id, "123");
          assert.equal(records[0].body_text, canStore ? item.description : null);
          assert.match(sql, /insert into public\.news_companies/);
          assert.match(sql, /insert into public\.benzinga_articles/);
          return result([{ id: "5" }]);
        }
        return result();
      });
      assert.deepEqual(await storeBenzingaNews(db, [item]), { sources: 1, newItems: [5] });
      assert.ok(queries.includes("commit"));
    }
  });
  await test("disabled source does not request Benzinga", async () => {
    const db = fakeDb(async () => result());
    const fetcher: typeof fetch = async () => { throw new Error("unexpected network request"); };
    assert.deepEqual(await pollBenzingaNews(db, { token: "", fetch: fetcher }), { sources: 0, newItems: [] });
  });
  await test("insertion failure rolls back and propagates", async () => {
    const queries: string[] = [];
    const db = fakeDb(async (sql) => {
      queries.push(sql);
      if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
      if (sql.includes("select can_store_body")) return result([{ can_store_body: true }]);
      if (sql.includes("with input as")) throw new Error("write failed");
      return result();
    });
    await assert.rejects(storeBenzingaNews(db, [item]), /write failed/);
    assert.ok(queries.includes("rollback"));
  });
  if (isBuiltin("node:sqlite")) {
    await test("SQLite import preserves article identities and company links across batches", () => withLegacyNews(async (path) => {
      const original = readFileSync(path);
      const writes: unknown[][] = [];
      const db = fakeDb(async (sql, values) => {
        if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
        if (sql.includes("select can_store_body")) return result([{ can_store_body: false }]);
        if (!sql.includes("with input as")) return result();
        const payload: unknown = JSON.parse(String(values[0]));
        assert.ok(Array.isArray(payload));
        writes.push(payload);
        return result([{ id: String(writes.length) }]);
      });

      assert.deepEqual(await importBenzingaSqlite(db, path), { read: 101, inserted: 2 });
      assert.deepEqual(writes.map((batch) => batch.length), [101, 1]);
      const quote = {
        url: "https://www.benzinga.com/quote/AAA", title: "Fixture article",
        published_at: "2025-01-02T14:00:00.000Z", tickers: ["AAA"], body_text: null,
      };
      assert.deepEqual(writes[0][0], { ...quote, source_item_id: "42", article_id: "42" });
      assert.deepEqual(writes[1][0], { ...quote, source_item_id: "43", article_id: "43" });
      const shared = { ...quote, url: "https://example.test/400", tickers: ["AAA", "BBB"], source_item_id: null };
      assert.deepEqual(writes[0].slice(-2), [
        { ...shared, article_id: "57" },
        { ...shared, article_id: "58" },
      ]);
      assert.deepEqual(readFileSync(path), original);
    }));
    await test("SQLite import fails instead of reporting success for a disabled destination source", () => withLegacyNews(async (path) => {
      const db = fakeDb(async (sql) => {
        if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
        assert.doesNotMatch(sql, /insert into public\.news/);
        return result();
      });
      await assert.rejects(importBenzingaSqlite(db, path), /Benzinga source must be enabled/);
    }));
    await test("SQLite sync waits between passes, picks up new rows, and cancels a pending wait", () => withLegacyNews(async (path) => {
      const { DatabaseSync } = await import("node:sqlite");
      const stop = new AbortController();
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(2_000)]);
      const newUrl = "https://example.test/arrived-between-passes";
      const intervalMs = 25;
      let firstFinished: number | undefined;
      let secondStarted: number | undefined;
      const db = fakeDb(async (sql, values) => {
        if (firstFinished !== undefined) secondStarted ??= performance.now();
        if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
        if (sql.includes("select can_store_body")) return result([{ can_store_body: false }]);
        if (sql.includes("with input as") && String(values[0]).includes(newUrl)) return result([{ id: "501" }]);
        return result();
      });

      const passes = runBenzingaSqlite(db, path, signal, intervalMs);
      assert.deepEqual(await passes.next(), { done: false, value: { read: 101, inserted: 0 } });
      const writer = new DatabaseSync(path);
      try {
        writer.prepare("insert into news (id, source, url) values (501, 'benzinga', ?)").run(newUrl);
      } finally {
        writer.close();
      }
      firstFinished = performance.now();
      assert.deepEqual(await passes.next(), { done: false, value: { read: 102, inserted: 1 } });
      assert.ok(secondStarted !== undefined && secondStarted - firstFinished >= intervalMs - 1);
      const waiting = passes.next();
      stop.abort();
      assert.deepEqual(await waiting, { done: true, value: undefined });
    }));
    await test("SQLite sync finishes the active write but stops before the next batch", () => withLegacyNews(async (path) => {
      const stop = new AbortController();
      const queries: string[] = [];
      const db = fakeDb(async (sql) => {
        queries.push(sql);
        if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
        if (sql.includes("select can_store_body")) return result([{ can_store_body: false }]);
        if (sql.includes("with input as")) {
          stop.abort();
          return result([{ id: "5" }]);
        }
        return result();
      });
      const passes = runBenzingaSqlite(db, path, stop.signal, 600_000);
      assert.deepEqual(await passes.next(), { done: false, value: { read: 100, inserted: 1 } });
      assert.ok(queries.includes("commit"));
      assert.equal((await passes.next()).done, true);
    }));
  } else {
    console.log("Skipping SQLite import checks: requires Node.js 22.13 or newer");
  }
  if (!finish("ingest Benzinga storage")) process.exit(1);
}
main();
