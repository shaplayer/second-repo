/** Unit tests for test-alert input validation and its database boundary. */
import assert from "node:assert/strict";
import type { QueryResult } from "pg";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { scheduleTestAlert, searchTestRecipients, TestAlertInputError } from "./test-alerts";

const validInput = {
  subject: "Delivery check",
  body: "This is a test.",
  scheduledAt: "2096-02-29T12:00:00.000Z",
  recipients: ["1"],
  confirm: true,
};

function result(rows: Record<string, unknown>[] = []): QueryResult {
  return { command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows };
}

async function main() {
  console.log("alert test-alerts unit tests");

  await test("invalid test-alert input is rejected before the database is queried", async () => {
    let queries = 0;
    const db = fakeDb(async () => {
      queries++;
      return result();
    });
    const invalid = [
      [{ ...validInput, confirm: false }, /Confirm/],
      [{ ...validInput, subject: " " }, /subject/],
      [{ ...validInput, subject: "Line one\nLine two" }, /subject/],
      [{ ...validInput, body: "x".repeat(2001) }, /message/],
      [{ ...validInput, body: "You should sell this" }, /trading instructions/],
      [{ ...validInput, subject: "Buy now" }, /trading instructions/],
      [{ ...validInput, scheduledAt: "2099-02-30T12:00:00Z" }, /time in the future/],
      [{ ...validInput, scheduledAt: "2096-02-29T12:00:00+00:00" }, /valid date and time/],
      [{ ...validInput, recipients: [] }, /recipient/],
      [{ ...validInput, recipients: ["1", "1"] }, /duplicates/],
      [{ ...validInput, recipients: ["0"] }, /recipient/],
    ] as const;

    for (const [input, message] of invalid) {
      await assert.rejects(
        scheduleTestAlert(db, "user-id", input),
        (error: unknown) => error instanceof TestAlertInputError && message.test(error.message),
      );
    }
    assert.equal(queries, 0);
  });

  await test("valid test-alert scheduling checks recipient eligibility and stores normalized values", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
      if (sql.startsWith("select s.id::text as id")) return result([{ id: "1" }]);
      if (sql.startsWith("insert into public.test_alerts")) return result([{ id: "42" }]);
      return result();
    });

    assert.equal(await scheduleTestAlert(db, "user-id", validInput), "42");
    const insert = calls.find((call) => call.sql.startsWith("insert into public.test_alerts"));
    assert.ok(insert);
    assert.deepEqual(insert.values, ["user-id", "Delivery check", "This is a test.", new Date(validInput.scheduledAt)]);
    assert.deepEqual(calls.at(-2)?.values, ["42", ["1"]]);
    assert.equal(calls.at(-1)?.sql, "commit");
  });

  await test("recipient lookup normalizes a search term and skips too-short queries", async () => {
    let queryCount = 0;
    const db = fakeDb(async (sql, values) => {
      queryCount++;
      assert.match(sql, /s\.status = 'active'/);
      assert.match(sql, /not exists \(select 1 from public\.suppressions/);
      assert.deepEqual(values, ["ann"]);
      return result([{ id: "7", address: "ann@example.org" }]);
    });

    assert.deepEqual(await searchTestRecipients(db, " ANN "), [{ id: "7", address: "ann@example.org" }]);
    assert.deepEqual(await searchTestRecipients(db, "a"), []);
    assert.equal(queryCount, 1);
  });

  if (!finish("alert test-alerts unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("alert test-alerts unit tests could not run:", error);
  process.exit(1);
});
