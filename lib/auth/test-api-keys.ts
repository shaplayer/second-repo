/** Tests for API key helpers using a fake database. Run with `npm test`. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { authenticateApiKey, createApiKey } from "./api-keys";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});

async function main() {
  console.log("API key tests");

  await test("created keys are unique and inserted as hashes with their name and creator", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return result();
    });

    const first = await createApiKey(db, "First application", "user-1");
    const second = await createApiKey(db, "Second application", "user-2");
    assert.match(first, /^[A-Za-z0-9_-]{43}$/);
    assert.match(second, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(first, second);
    assert.equal(calls.length, 2);
    for (const [index, key, name, userId] of [
      [0, first, "First application", "user-1"],
      [1, second, "Second application", "user-2"],
    ] as const) {
      assert.match(calls[index].sql, /insert into public\.api_keys\s*\(key_hash, name, created_by\) values \(\$1, \$2, \$3\)/i);
      assert.deepEqual(calls[index].values, [hash(key), name, userId]);
    }
  });

  await test("authentication looks up the hashed key and returns its name", async () => {
    const token = "a".repeat(43);
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return result(values[0] === hash(token) ? [{ name: "Test application" }] : []);
    });

    assert.equal(await authenticateApiKey(db, `Bearer ${token}`), "Test application");
    assert.equal(await authenticateApiKey(db, `bEaReR ${token}`), "Test application");
    assert.equal(await authenticateApiKey(db, `Bearer ${"b".repeat(43)}`), null);
    assert.equal(calls.length, 3);
    for (const call of calls) {
      assert.match(call.sql, /select name from public\.api_keys where key_hash = \$1/i);
    }
    assert.deepEqual(calls.map((call) => call.values), [[hash(token)], [hash(token)], [hash("b".repeat(43))]]);
  });

  await test("missing and malformed authorization headers are rejected without querying", async () => {
    const token = "a".repeat(43);
    let queries = 0;
    const db = fakeDb(async () => {
      queries++;
      return result();
    });
    for (const header of [
      null, "", token, `Basic ${token}`, `Bearer ${token.slice(1)}`, `Bearer ${token}x`,
      `Bearer ${token.slice(0, -1)}+`, `Bearer  ${token}`, `Bearer ${token} `,
    ]) {
      assert.equal(await authenticateApiKey(db, header), null, String(header));
    }
    assert.equal(queries, 0);
  });

  await test("creation and authentication propagate database errors", async () => {
    const error = new Error("database unavailable");
    const db = fakeDb(async () => { throw error; });
    await assert.rejects(createApiKey(db, "Test application", "user-1"), (actual) => actual === error);
    await assert.rejects(authenticateApiKey(db, `Bearer ${"a".repeat(43)}`), (actual) => actual === error);
  });

  if (!finish("API key tests")) process.exit(1);
}

main().catch((error) => {
  console.error("API key tests could not run:", (error as Error).message);
  process.exit(1);
});
