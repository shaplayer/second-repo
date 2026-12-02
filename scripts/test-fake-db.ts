/** Tests for the fake database client. Run with `npm test`. */
import assert from "node:assert/strict";
import { finish, test } from "./testing";
import { fakeDb } from "./testing-fake-db";

async function main() {
  console.log("fake database tests");

  await test("fake database returns query results without connecting", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.equal(sql, "select $1 as value");
      assert.deepEqual(values, [42]);
      return { command: "SELECT", rowCount: 1, oid: 0, fields: [], rows: [{ value: 42 }] };
    });
    const result = await db.query("select $1 as value", [42]);
    assert.deepEqual(result.rows, [{ value: 42 }]);
    assert.throws(() => db.query({ text: "select 1" }), /only supports promise-based text queries/);
    await assert.rejects(db.connect(), /cannot connect/);
  });

  if (!finish("fake database tests")) process.exit(1);
}

main();
