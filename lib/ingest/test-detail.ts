import assert from "node:assert/strict";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { filingIndexUrl } from "../sec/filing-index";
import { MAX_BODY_CHARS, processFilingDetails } from "./detail";
import { fixture, result, stubSec } from "./test-support";

const accession = "0009000002-26-000107";
const index = filingIndexUrl(9000002, accession);
const folder = "https://www.sec.gov/Archives/edgar/data/9000002/000900000226000107/";
const row = { accession, cik: "9000002", form: "8-K", items: ["2.02"], accepted_at: new Date("2026-11-04T22:21:40Z"),
  index_url: index, primary_url: index, company_name: "Halcyon Grid Systems Corp", ticker: "HGRD", exchange: "NYSE" };

async function main() {
  await test("filing details store a release, its headline and the primary document", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("select f.accession")) return result([row]);
      return result();
    });
    const sec = stubSec({ [index]: fixture("index-8k-release.htm"), [`${folder}hgrd-ex991_q32026.htm`]: fixture("ex99-1-release.htm") });
    assert.deepEqual(await processFilingDetails(db, sec.client, { now: new Date("2026-11-05T12:00:00Z") }), { done: 1, failed: 0 });
    const news = calls.find((c) => c.sql.includes("insert into public.news"))!;
    assert.equal(news.values[0], accession);
    assert.equal(news.values[1], "EX-99.1");
    assert.match(String(news.values[5]), /Halcyon Grid Systems Reports/);
    assert.ok(String(news.values[6]).length <= MAX_BODY_CHARS);
    assert.equal(news.values[7], `${folder}hgrd-ex991_q32026.htm`);
    const update = calls.find((c) => c.sql.includes("primary_document ="))!;
    assert.deepEqual(update.values.slice(0, 3), [accession, `${folder}hgrd-20261104.htm`, "hgrd-20261104.htm"]);
  });
  await test("failed filings record errors and paused clients do not fetch", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return sql.includes("select f.accession") ? result([row]) : result();
    });
    assert.deepEqual(await processFilingDetails(db, stubSec({}).client), { done: 0, failed: 1 });
    assert.match(String(calls.find((c) => c.sql.includes("detail_error = $2"))?.values[1]), /404/);
    const paused = stubSec({}, 1);
    assert.deepEqual(await processFilingDetails(db, paused.client), { done: 0, failed: 0 });
    assert.deepEqual(paused.calls, []);
  });
  await test("Form 4 creates a rule summary from the raw XML", async () => {
    const trade = "0009100001-26-000004";
    const tradeIndex = filingIndexUrl(9000002, trade);
    const tradeFolder = "https://www.sec.gov/Archives/edgar/data/9000002/000910000126000004/";
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return sql.includes("select f.accession") ? result([{ ...row, accession: trade, form: "4", index_url: tradeIndex, primary_url: tradeIndex }]) : result();
    });
    const sec = stubSec({ [tradeIndex]: fixture("index-form4.htm"), [`${tradeFolder}wk-form4_1730412345.xml`]: fixture("form4-buy.xml") });
    assert.deepEqual(await processFilingDetails(db, sec.client), { done: 1, failed: 0 });
    const summary = calls.find((call) => call.sql.includes("insert into public.summaries"))!;
    assert.match(summary.sql, /'rule'/);
    assert.equal(summary.values[0], trade);
    assert.equal(summary.values[1], "Chief Financial Officer bought 40,000 shares");
    assert.equal(summary.values[7], `${tradeFolder}xslF345X05/wk-form4_1730412345.xml`);
  });
  await test("a broken filing index falls back to the folder listing", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return sql.includes("select f.accession") ? result([row]) : result();
    });
    const sec = stubSec({
      [`${folder}index.json`]: JSON.stringify({ directory: { item: [{ name: "hgrd-20261104.htm" }, { name: "hgrd-ex991_q32026.htm" }] } }),
      [`${folder}hgrd-ex991_q32026.htm`]: fixture("ex99-1-release.htm"),
    });
    assert.deepEqual(await processFilingDetails(db, sec.client), { done: 1, failed: 0 });
    assert.ok(sec.calls.includes(`${folder}index.json`));
    assert.ok(calls.some((call) => call.sql.includes("insert into public.news")));
  });
  await test("release text is truncated at the storage limit", async () => {
    let body = "";
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("select f.accession")) return result([row]);
      if (sql.includes("insert into public.news")) body = String(values[6]);
      return result();
    });
    const sec = stubSec({
      [index]: fixture("index-8k-release.htm"),
      [`${folder}hgrd-ex991_q32026.htm`]: `<p>Halcyon Announces a Significant Expansion Today</p><p>${"word ".repeat(50_000)}</p>`,
    });
    assert.deepEqual(await processFilingDetails(db, sec.client), { done: 1, failed: 0 });
    assert.equal(body.length, MAX_BODY_CHARS);
  });
  if (!finish("ingest details")) process.exit(1);
}
main();
