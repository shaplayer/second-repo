/** Snapshot persistence tests for lib/health/snapshot.ts using fakeDb. */
import assert from "node:assert/strict";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { NO_SCORE, saveSnapshot, scoreCompany } from "./index";
import { FIXTURE_TODAY, fixture } from "./health-test-utils";

type CapturedQuery = { sql: string; values: unknown[] };

const jsonValue = (value: unknown) => JSON.parse(String(value)) as unknown;

async function main() {
  console.log("health snapshot tests");

  await test("saveSnapshot sends scored snapshots and same-day updates through the upsert", async () => {
    const queries: CapturedQuery[] = [];
    const db = fakeDb(async (sql, values) => {
      queries.push({ sql, values });
      return { command: "INSERT", rowCount: 1, oid: 0, fields: [], rows: [] };
    });
    const { facts, profile, cik } = fixture("beta-bionics");
    const growth = scoreCompany(facts, profile, { today: FIXTURE_TODAY, growthRules: true });

    await saveSnapshot(db, cik, growth);
    assert.equal(queries.length, 1);
    assert.match(queries[0].sql, /insert into public\.fundamentals_snapshots/i);
    assert.match(queries[0].sql, /on conflict \(cik, as_of\) do update set/i);
    assert.deepEqual(queries[0].values, [
      cik,
      FIXTURE_TODAY,
      JSON.stringify(growth.quarters),
      JSON.stringify({ ...growth.ttm, cash: growth.cash }),
      JSON.stringify(growth.health),
      "Strong",
      "growth",
      null,
      "2026-10-27",
    ]);

    const standard = scoreCompany(facts, profile, { today: FIXTURE_TODAY, growthRules: false });
    await saveSnapshot(db, cik, standard);
    assert.equal(queries.length, 2);
    assert.deepEqual(queries[1].values.slice(0, 2), [cik, FIXTURE_TODAY]);
    assert.deepEqual(jsonValue(queries[1].values[4]), standard.health);
    assert.deepEqual(queries[1].values.slice(5, 8), ["Weak", "standard", null]);

    await saveSnapshot(db, cik, scoreCompany(facts, profile, { today: "2026-11-11", growthRules: false }));
    assert.deepEqual(queries[2].values.slice(0, 2), [cik, "2026-11-11"]);
  });

  await test("saveSnapshot stores no-score details and rejects invalid CIKs before querying", async () => {
    const queries: CapturedQuery[] = [];
    const db = fakeDb(async (sql, values) => {
      queries.push({ sql, values });
      return { command: "INSERT", rowCount: 1, oid: 0, fields: [], rows: [] };
    });
    const { facts, profile, cik } = fixture("edible-garden");
    const noScore = scoreCompany(facts, profile, { today: FIXTURE_TODAY, growthRules: false });

    await saveSnapshot(db, cik, noScore);
    assert.deepEqual(queries[0].values.slice(5, 9), [null, "standard", NO_SCORE.notEnoughReports, "2026-08-14"]);
    assert.deepEqual(jsonValue(queries[0].values[4]), noScore.health);

    const queryCount = queries.length;
    await assert.rejects(saveSnapshot(db, 0, noScore), /CIK/);
    assert.equal(queries.length, queryCount);
  });

  if (!finish("health snapshot tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("health snapshot tests could not run:", error instanceof Error ? error.message : error);
  process.exit(1);
});
