import assert from "node:assert/strict";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { SecHttpError } from "../sec/client";
import { companyAtomUrl, companyFactsUrl, submissionsUrl } from "../sec/submissions";
import { nextCompaniesToRefresh, refreshCompanyHealth, refreshCompanyProfile, type HealthDeps } from "./company";
import { fixture, result, stubSec } from "./test-support";

async function main() {
  await test("company profile records historic filings but leaves recent filings to the live feed", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("returning exchange")) return result([{ exchange: "Nasdaq" }]);
      return result();
    });
    const sec = stubSec({ [submissionsUrl(320193)]: fixture("submissions-320193.json"), [companyAtomUrl(320193)]: fixture("company-atom-320193.xml") });
    await refreshCompanyProfile(db, sec.client, 320193, { now: new Date("2026-11-09T21:35:00Z") });
    const history = calls.find((c) => c.sql.includes("insert into public.filings"))!;
    const rows = JSON.parse(String(history.values[0])) as { accession: string; primary_url: string }[];
    assert.equal(rows.length, 60);
    assert.ok(!rows.some((r) => r.accession === "0001140361-26-042798"));
    assert.ok(rows.every((r) => r.primary_url.startsWith("https://www.sec.gov/Archives/")));
    assert.match(history.sql, /detail_checked_at, matched_at/);
    assert.ok(calls.some((c) => c.sql.includes("profile_checked_at = now()")));
  });
  await test("profile 404 is marked checked while server errors propagate", async () => {
    const calls: string[] = [];
    const db = fakeDb(async (sql) => { calls.push(sql); return result(); });
    await refreshCompanyProfile(db, stubSec({}).client, 1);
    assert.match(calls[0], /profile_checked_at = now/);
    calls.length = 0;
    await assert.rejects(refreshCompanyProfile(db, stubSec({ [submissionsUrl(1)]: () => { throw new SecHttpError(503, "stub"); } }).client, 1), SecHttpError);
    assert.equal(calls.length, 0);
  });
  await test("health scoring receives SEC facts and company profile, and marks checked", async () => {
    const calls: string[] = [];
    const db = fakeDb(async (sql) => {
      calls.push(sql);
      return sql.includes("select sic") ? result([{ sic: "3990", is_emerging_growth: true }]) : result();
    });
    let saved = false;
    const deps: HealthDeps<string> = {
      scoreCompany: (facts, profile, options) => {
        assert.equal(Number((facts as { cik: number }).cik), 2084272);
        assert.deepEqual(profile, { sic: "3990", isEmergingGrowth: true });
        assert.deepEqual(options, { today: "2026-11-10", growthRules: true });
        return "scored";
      },
      saveSnapshot: async (_db, cik, score) => { assert.equal(cik, 2084272); assert.equal(score, "scored"); saved = true; },
    };
    await refreshCompanyHealth(db, stubSec({ [companyFactsUrl(2084272)]: fixture("companyfacts-2084272.json") }).client, 2084272,
      { today: "2026-11-10", growthRules: true }, deps);
    assert.ok(saved);
    assert.ok(calls.some((sql) => sql.includes("facts_checked_at = now()")));
  });
  await test("refresh selection converts CIKs and clamps invalid limits", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /profile_checked_at/);
      assert.deepEqual(values, [0, 0]);
      return result([{ cik: "320193" }]);
    });
    assert.deepEqual(await nextCompaniesToRefresh(db, "profile", -1, -3), [320193]);
  });
  await test("missing facts are marked checked; SEC failures are retried", async () => {
    const calls: string[] = [];
    const db = fakeDb(async (sql) => {
      calls.push(sql);
      return sql.includes("select sic") ? result([{ sic: null, is_emerging_growth: null }]) : result();
    });
    const opts = { today: "2026-11-10", growthRules: false };
    await refreshCompanyHealth(db, stubSec({}).client, 2074652, opts);
    assert.ok(calls.some((sql) => sql.includes("facts_checked_at = now()")));
    calls.length = 0;
    await assert.rejects(refreshCompanyHealth(db, stubSec({
      [companyFactsUrl(2074652)]: () => { throw new SecHttpError(503, "stub"); },
    }).client, 2074652, opts), SecHttpError);
    assert.equal(calls.length, 1);
  });
  await test("scoring failures are marked checked and propagated", async () => {
    const calls: string[] = [];
    const db = fakeDb(async (sql) => {
      calls.push(sql);
      return sql.includes("select sic") ? result([{ sic: null, is_emerging_growth: null }]) : result();
    });
    const deps: HealthDeps<never> = {
      scoreCompany: () => { throw new Error("unexpected numbers"); },
      saveSnapshot: async () => { throw new Error("should not save"); },
    };
    await assert.rejects(refreshCompanyHealth(db, stubSec({ [companyFactsUrl(1)]: "{}" }).client, 1,
      { today: "2026-11-10", growthRules: false }, deps), /unexpected numbers/);
    assert.ok(calls.some((sql) => sql.includes("facts_checked_at = now()")));
  });
  if (!finish("ingest company")) process.exit(1);
}
main();
