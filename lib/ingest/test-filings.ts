import assert from "node:assert/strict";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { currentFeedUrl } from "../sec/current-feed";
import { pollCurrentFilings } from "./filings";
import { fixture, result, stubSec } from "./test-support";

async function main() {
  await test("pollCurrentFilings stores classified filings, excludes reporting parties and deduplicates", async () => {
    const stored = new Set<string>();
    let rows: Record<string, unknown>[] = [];
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("select cik, exchange, ticker")) return result([
        { cik: "9000001", ticker: "NWBT", exchange: "Nasdaq" },
        { cik: "9000002", ticker: "HGRD", exchange: "NYSE" },
        { cik: "9000003", ticker: "CPLMF", exchange: "OTC" },
        { cik: "9000005", ticker: "BWPY", exchange: "Nasdaq" },
        { cik: "9000006", ticker: "KSFN", exchange: "NYSE" },
      ]);
      if (sql.includes("select accession from public.filings")) {
        return result((values[0] as string[]).filter((id) => stored.has(id)).map((accession) => ({ accession })));
      }
      if (sql.includes("insert into public.companies")) return result();
      if (sql.includes("insert into public.filings")) {
        rows = JSON.parse(String(values[0]));
        for (const row of rows) stored.add(String(row.accession));
        return result(rows.map((row) => ({ accession: row.accession })));
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const sec = stubSec({ [currentFeedUrl(0, 100)]: fixture("current-feed.xml") });
    const first = await pollCurrentFilings(db, sec.client, { maxPages: 2 });
    assert.equal(first.fetchedPages, 1);
    assert.equal(first.newFilings.length, 10);
    const trade = rows.find((row) => row.accession === "0009100001-26-000004");
    assert.deepEqual([trade?.cik, trade?.category], [9000002, "insider"]);
    assert.ok(rows.every((row) => String(row.index_url).startsWith("https://www.sec.gov/Archives/")));
    assert.deepEqual(await pollCurrentFilings(db, sec.client, { maxPages: 2 }), { fetchedPages: 1, newFilings: [] });
  });
  await test("SEC errors propagate to the caller", async () => {
    const db = fakeDb(async () => result());
    await assert.rejects(pollCurrentFilings(db, stubSec({}).client, { maxPages: 1 }), /404/);
  });
  await test("full pages are read until all collected filings are already present", async () => {
    const entry = fixture("current-feed.xml").match(/<entry>[\s\S]*?<\/entry>/)?.[0];
    assert.ok(entry);
    const page = `<feed>${entry.repeat(100)}</feed>`;
    let inserted = false;
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("select cik, exchange, ticker")) return result([{ cik: "9000001", ticker: "NWBT", exchange: "Nasdaq" }]);
      if (sql.includes("select accession from public.filings")) {
        return result(inserted ? (values[0] as string[]).map((accession) => ({ accession })) : []);
      }
      if (sql.includes("insert into public.filings")) {
        inserted = true;
        return result((JSON.parse(String(values[0])) as { accession: string }[]).map(({ accession }) => ({ accession })));
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const sec = stubSec({ [currentFeedUrl(0, 100)]: page, [currentFeedUrl(100, 100)]: page });
    const out = await pollCurrentFilings(db, sec.client, { maxPages: 5 });
    assert.equal(out.fetchedPages, 2);
    assert.equal(out.newFilings.length, 1);
    assert.deepEqual(sec.calls, [currentFeedUrl(0, 100), currentFeedUrl(100, 100)]);
  });
  if (!finish("ingest filings")) process.exit(1);
}
main();
