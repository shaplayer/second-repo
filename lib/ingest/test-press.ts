import assert from "node:assert/strict";
import { Pool } from "pg";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { runWorker } from "../../scripts/worker";
import { currentFeedUrl } from "../sec/current-feed";
import { pollPressFeeds, resetPressBackoff } from "./press";
import { result, stubSec } from "./test-support";

const feed = "https://wire.example.org/feed";
const xml = `<rss><channel><item><title>Halcyon expands its business</title>
<link>https://wire.example.org/article</link><description>Halcyon (NYSE: HGRD) announced an expansion.</description>
<pubDate>Thu, 05 Nov 2026 13:00:00 GMT</pubDate></item></channel></rss>`;

async function main() {
  await test("enabled press source resolves tickers and respects body permissions", async () => {
    for (const canStore of [false, true]) {
      const db = fakeDb(async (sql, values) => {
        if (sql.includes("from public.news_sources")) return result([{ key: "wire", can_store_body: canStore }]);
        if (sql.includes("from public.company_tickers")) return result([{ ticker: "HGRD", cik: "9000002", name: "Halcyon" }]);
        if (sql.includes("insert into public.news")) {
          const rows = JSON.parse(String(values[1]));
          assert.equal(rows[0].cik, 9000002);
          assert.equal(rows[0].body_text, canStore ? "Halcyon (NYSE: HGRD) announced an expansion." : null);
          return result([{ id: "1" }]);
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      });
      const fetcher: typeof fetch = async () => new Response(xml);
      assert.deepEqual(await pollPressFeeds(db, { feeds: [{ source: "wire", url: feed }], fetch: fetcher }), { sources: 1, newItems: [1] });
    }
  });
  await test("refused feeds are held back while other feeds continue", async () => {
    resetPressBackoff();
    const db = fakeDb(async () => result([{ key: "wire", can_store_body: false }]));
    let count = 0;
    const fetcher: typeof fetch = async () => { count++; return new Response("", { status: 403 }); };
    const original = console.warn;
    console.warn = () => {};
    try {
      await pollPressFeeds(db, { feeds: [{ source: "wire", url: feed }], fetch: fetcher, now: () => 1_000 });
      await pollPressFeeds(db, { feeds: [{ source: "wire", url: feed }], fetch: fetcher, now: () => 2_000 });
      assert.equal(count, 1);
      await pollPressFeeds(db, { feeds: [{ source: "wire", url: feed }], fetch: fetcher, now: () => 1_802_000 });
      assert.equal(count, 2);
    } finally { console.warn = original; resetPressBackoff(); }
  });
  await test("disabled sources are not fetched", async () => {
    const db = fakeDb(async () => result());
    const fetcher: typeof fetch = async () => { throw new Error("disabled feed fetched"); };
    assert.deepEqual(await pollPressFeeds(db, { feeds: [{ source: "wire", url: feed }], fetch: fetcher }), { sources: 0, newItems: [] });
  });
  await test("the main worker imports newswire RSS without polling Benzinga", async () => {
    let queriedBenzinga = false;
    const storedSources: unknown[] = [];
    const client = fakeDb(async (sql, values) => {
      if (sql.includes("from public.news_sources")) {
        if (sql.includes("key = 'benzinga'")) {
          queriedBenzinga = true;
          return result([{ key: "benzinga", can_store_body: false }]);
        }
        return result([{ key: "businesswire", can_store_body: false }]);
      }
      if (sql.includes("insert into public.news")) {
        storedSources.push(values[0]);
        return result([{ id: "1" }]);
      }
      if (sql.includes("as items,") && sql.includes("as events")) return result([{ items: "0", events: "0" }]);
      return result();
    });
    const db = new Pool();
    Object.defineProperty(client, "release", { value: () => {} });
    Object.defineProperties(db, { query: { value: client.query }, connect: { value: async () => client } });
    const { client: sec } = stubSec({ [currentFeedUrl(0, 100)]: "<feed/>" });
    try {
      await runWorker({ db, sec, sending: false, summaries: false, once: true, pressFetch: async () => new Response(xml) });
      assert.equal(queriedBenzinga, false, "the main worker checked the Benzinga source");
      assert.deepEqual(storedSources, ["businesswire"]);
    } finally {
      await db.end();
    }
  });
  if (!finish("ingest press")) process.exit(1);
}
main();
