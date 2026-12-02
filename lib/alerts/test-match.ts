/** Unit tests for the matcher's database boundary and result aggregation. */
import assert from "node:assert/strict";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { matchNewItems, MAX_ALERT_AGE_HOURS } from "./match";

const result = (rows: Record<string, unknown>[] = []) => ({ command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows });

async function main() {
  console.log("alert matcher unit tests");

  await test("matches each item type transactionally and aggregates the returned counts", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const counts = [{ items: "2", events: "3" }, { items: "4", events: "5" }, { items: "1", events: "2" }];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
      if (sql.startsWith("with todo")) return result([counts.shift()!]);
      return result();
    });
    assert.deepEqual(await matchNewItems(db, 27), { filings: 2, releases: 4, picks: 1, events: 10 });
    const queries = calls.filter((c) => c.sql.startsWith("with todo"));
    assert.deepEqual(queries.map((c) => c.values), [[27, MAX_ALERT_AGE_HOURS], [27, MAX_ALERT_AGE_HOURS], [MAX_ALERT_AGE_HOURS]]);
    for (const { sql } of queries) {
      assert.match(sql, /s\.status = 'active' and s\.channel = 'email'/);
      assert.match(sql, /on conflict on constraint alert_events_once_per_person_per_item do nothing/);
      assert.match(sql, /for update skip locked/);
      assert.match(sql, /make_interval\(hours => \$/);
    }
    assert.match(queries[0].sql, /t\.category = any\(s\.categories\)/);
    assert.match(queries[1].sql, /t\.source <> 'sec'/);
    assert.match(queries[2].sql, /distinct on \(t\.id, s\.address\)/);
    assert.equal(calls.filter((c) => c.sql === "commit").length, 3);
  });

  await test("default batch size is passed through and failures roll back without matching later types", async () => {
    const calls: string[] = [];
    const failure = new Error("matcher database failure");
    const db = fakeDb(async (sql, values) => {
      calls.push(sql);
      if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
      if (sql.startsWith("with todo")) {
        assert.deepEqual(values, [500, MAX_ALERT_AGE_HOURS]);
        throw failure;
      }
      return result();
    });
    await assert.rejects(matchNewItems(db), (error) => error === failure);
    assert.equal(calls.at(-1), "rollback");
    assert.equal(calls.filter((sql) => sql.startsWith("with todo")).length, 1);
  });

  if (!finish("alert matcher unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("alert matcher unit tests could not run:", error);
  process.exit(1);
});
