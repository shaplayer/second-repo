import assert from "node:assert/strict";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { runJob, setJobDetail } from "./state";
import { result } from "./test-support";

async function main() {
  await test("runJob records successful and failed jobs and logs failures", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => { calls.push({ sql, values }); return result(); });
    assert.equal(await runJob(db, "test.job", async () => 42), 42);
    assert.match(calls[0].sql, /last_run_at/);
    assert.match(calls[1].sql, /last_success_at/);
    const logs: string[] = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.map(String).join(" "));
    try {
      assert.equal(await runJob(db, "test.job", async () => { throw new Error("SEC\n unreachable"); }), null);
      assert.match(logs[0], /SEC unreachable/);
      assert.deepEqual(calls.at(-1)?.values, ["test.job", "SEC unreachable"]);
    } finally { console.error = original; }
  });

  await test("job still runs if its state cannot be recorded", async () => {
    const db = fakeDb(async () => { throw new Error("connection lost"); });
    const original = console.error;
    const logs: string[] = [];
    console.error = (...args) => logs.push(args.map(String).join(" "));
    try {
      assert.equal(await runJob(db, "test.job", async () => "ran"), "ran");
      assert.equal(logs.length, 2);
      assert.ok(logs.every((line) => line.includes("connection lost")));
    } finally { console.error = original; }
  });

  await test("setJobDetail replaces the JSON detail and propagates errors", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /detail = excluded\.detail/);
      assert.deepEqual(values, ["job", '{"pages":3}']);
      return result();
    });
    await setJobDetail(db, "job", { pages: 3 });
    await assert.rejects(setJobDetail(fakeDb(async () => { throw new Error("failed"); }), "job", {}), /failed/);
  });
  if (!finish("ingest state")) process.exit(1);
}
main();
