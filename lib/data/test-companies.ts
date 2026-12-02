/** Unit and fakeDB integration tests for lib/data/companies.ts. */
import assert from "node:assert/strict";
import {
  getCompanyByCik, getCompanyByTicker, getSnapshot, markViewed, popularChecks, searchCompanies, trendingCompanies,
} from "./companies";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});
const companyRow = {
  cik: "320193", ticker: "AAPL", name: "Apple Inc.", exchange: "Nasdaq",
  tv_symbol: "NASDAQ:AAPL", sic_description: "Electronic Computers", city: "Cupertino",
  state: "CA", website: "https://www.apple.com", is_emerging_growth: false,
  profile_ready: true, facts_ready: true,
};

async function main() {
  console.log("data companies unit tests");

  await test("ticker and CIK lookups normalize and validate inputs", async () => {
    const calls: unknown[][] = [];
    const db = fakeDb(async (_sql, values) => {
      calls.push(values);
      return result([companyRow]);
    });
    assert.equal((await getCompanyByTicker(db, " $aapl "))?.cik, 320193);
    assert.equal((await getCompanyByTicker(db, "BAD TICKER!")), null);
    assert.equal((await getCompanyByCik(db, 0)), null);
    assert.equal((await getCompanyByCik(db, 320193))?.tvSymbol, "NASDAQ:AAPL");
    assert.deepEqual(calls[0], ["AAPL"]);
    assert.deepEqual(calls[1], [320193]);
  });

  await test("searchCompanies escapes wildcards and maps verdicts", async () => {
    const db = fakeDb(async (_sql, values) => {
      assert.deepEqual(values, ["_A%", "\\_A\\%", 8]);
      return result([{ ...companyRow, verdict: "Strong" }]);
    });
    const found = await searchCompanies(db, "_A%");
    assert.equal(found[0].name, "Apple Inc.");
    assert.equal(found[0].verdict, "Strong");
    assert.deepEqual(await searchCompanies(db, " "), []);
  });

  await test("getSnapshot only accepts a completed scored snapshot", async () => {
    let withScore = true;
    const db = fakeDb(async () => result([{
      as_of: "2026-11-30", verdict: "Strong", rule_set: "growth", no_score_reason: null,
      score: withScore ? { verdict: "Strong", strong: 5, mixed: 1, weak: 0 } : null,
      quarters: [{ period: "2026-09-30" }], ttm: { revenue: 400 }, source_filed: "2026-10-30",
    }]));
    const snapshot = await getSnapshot(db, 320193);
    assert.equal(snapshot?.ruleSet, "growth");
    assert.equal(snapshot?.quarters.length, 1);
    withScore = false;
    assert.equal(await getSnapshot(db, 320193), null);
  });

  await test("markViewed, trendingCompanies and popularChecks map database rows", async () => {
    let call = 0;
    const db = fakeDb(async (sql) => {
      call++;
      if (sql.includes("update public.companies")) return result();
      if (call === 2) return result([{ ticker: "AAPL", name: "Apple Inc.", posts: "12" }]);
      return result([{ ticker: "AAPL", name: "Apple Inc.", verdict: "Strong", rule_set: "growth" }]);
    });
    await markViewed(db, 320193);
    assert.deepEqual(await trendingCompanies(db, 3), [{ ticker: "AAPL", name: "Apple Inc.", posts: 12 }]);
    assert.deepEqual(await popularChecks(db, 3), [{ ticker: "AAPL", name: "Apple Inc.", verdict: "Strong", ruleSet: "growth" }]);
  });

  if (!finish("data companies unit tests")) process.exit(1);
}

main();
