import assert from "node:assert/strict";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { pollBenzingaNews, storeBenzingaNews, type BenzingaItem } from "./benzinga";
import { result } from "./test-support";

const item: BenzingaItem = {
  title: "Company announces a new partnership", url: "https://www.benzinga.com/quote/TEST",
  publishedAt: "2026-11-05T13:00:00.000Z", ticker: "NWBT", tickers: ["NWBT", "HGRD"],
  company: null, usListed: true, sourceItemId: "123", articleId: "123",
  description: "The company announced a partnership to expand its business and provide more services to customers.",
};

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
  if (!finish("ingest Benzinga storage")) process.exit(1);
}
main();
