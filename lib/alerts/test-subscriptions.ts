/** Unit tests for subscription workflows using a fake database. */
import assert from "node:assert/strict";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { verify } from "../auth/secret";
import { COMPANY_CATEGORIES, confirmSignup, signUp, stopOwnSubscription, suppressAddress, unsubscribe } from "./subscriptions";

const result = (rows: Record<string, unknown>[] = []) => ({ command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows });
const email = "reader@example.org";
const token = "a".repeat(43);
const request = { email, cik: 320193, source: "home", consentText: "Please send alerts", ip: "192.0.2.1", userAgent: "browser", batch: "batch_123456" };
const row = { id: "1", address: email, cik: null, ticker: null, company: null, categories: ["picks"], cadence: "instant", status: "pending", confirm_batch: request.batch, via: "confirm", direct: true };

function fixture(handler: (sql: string, values: unknown[]) => ReturnType<typeof result>) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const db = fakeDb(async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
    if (sql.includes("set_config('bigstocks.txn_probe'") || ["begin", "commit", "rollback"].includes(sql)) return result();
    return handler(sql, values);
  });
  return { db, calls };
}

async function main() {
  console.log("alert subscriptions unit tests");

  await test("new unverified subscriptions remain pending with consent and separate categories", async () => {
    const f = fixture((sql) => {
      if (sql.includes("from public.suppressions") || sql.includes("for update")) return result();
      if (sql.includes("insert into public.alert_subscriptions")) return result([{ id: "1" }]);
      throw new Error(`Unexpected query: ${sql}`);
    });
    const out = await signUp(f.db, request);
    assert.equal(out.pending, 2);
    assert.equal(out.activated, 0);
    assert.equal(out.batch, request.batch);
    assert.match(out.confirmToken ?? "", /^[A-Za-z0-9_-]{43}$/);
    const inserts = f.calls.filter((c) => c.sql.includes("insert into public.alert_subscriptions"));
    assert.deepEqual(inserts.map((c) => c.values.slice(1, 5)), [
      [email, null, ["picks"], "pending"], [email, 320193, COMPANY_CATEGORIES, "pending"],
    ]);
    assert.equal(inserts[0].values[5], out.confirmToken);
    assert.deepEqual(inserts[0].values.slice(7, 11), [request.consentText, request.ip, request.userAgent, request.source]);
    assert.equal(f.calls.at(-1)?.sql, "commit");
  });

  await test("verified address activates immediately; suppression stops sign-up before a transaction", async () => {
    const verified = fixture((sql) => {
      if (sql.includes("from public.suppressions") || sql.includes("for update")) return result();
      if (sql.includes("insert into public.alert_subscriptions")) return result([{ id: "1" }]);
      throw new Error(`Unexpected query: ${sql}`);
    });
    const out = await signUp(verified.db, { ...request, picks: false, verifiedEmail: email, userId: "user-1" });
    assert.deepEqual([out.activated, out.pending, out.confirmToken], [1, 0, null]);
    const insert = verified.calls.find((c) => c.sql.includes("insert into public.alert_subscriptions"))!;
    assert.deepEqual(insert.values.slice(0, 6), ["user-1", email, 320193, COMPANY_CATEGORIES, "active", null]);
    const suppressed = fixture(() => result([{ present: 1 }]));
    assert.equal((await signUp(suppressed.db, request)).suppressed, true);
    assert.equal(suppressed.calls.length, 1);
  });

  await test("existing pending subscriptions reuse their confirmation token; active ones remain unchanged", async () => {
    const f = fixture((sql, values) => {
      if (sql.includes("from public.suppressions")) return result();
      if (sql.includes("for update")) return result([values[1] === null
        ? { id: "1", status: "pending", confirm_token: token, unsubscribed_at: null }
        : { id: "2", status: "active", confirm_token: null, unsubscribed_at: null }]);
      if (sql.includes("update public.alert_subscriptions")) return result();
      throw new Error(`Unexpected query: ${sql}`);
    });
    const out = await signUp(f.db, request);
    assert.deepEqual([out.pending, out.alreadyActive, out.confirmToken], [1, 1, token]);
    const updates = f.calls.filter((c) => c.sql.includes("update public.alert_subscriptions"));
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0].values.slice(0, 3), ["1", token, request.batch]);
  });

  await test("confirming a batch activates only the waiting rows and records click evidence", async () => {
    const f = fixture((sql) => {
      if (sql.includes("case when s.confirm_token")) return result([row]);
      if (sql.includes("from public.suppressions")) return result();
      if (sql.includes("s.confirm_batch = $3")) return result([row]);
      if (sql.includes("update public.alert_subscriptions")) return result();
      throw new Error(`Unexpected query: ${sql}`);
    });
    assert.equal(await confirmSignup(f.db, "short", { ip: null, userAgent: null }), null);
    assert.equal(f.calls.length, 0);
    const out = await confirmSignup(f.db, token, { ip: "192.0.2.2", userAgent: "u".repeat(401) });
    assert.equal(out?.confirmed[0].status, "active");
    assert.deepEqual(f.calls.find((c) => c.sql.includes("s.confirm_batch = $3"))?.values, [email, "1", request.batch]);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("update public.alert_subscriptions"))?.values, [["1"], "192.0.2.2", "u".repeat(400)]);
  });

  await test("confirmation does not activate a suppressed address or an already-confirmed batch", async () => {
    for (const suppressed of [true, false]) {
      const f = fixture((sql) => {
        if (sql.includes("case when s.confirm_token")) return result([row]);
        if (sql.includes("from public.suppressions")) return result(suppressed ? [{ present: 1 }] : []);
        if (sql.includes("s.confirm_batch = $3")) return result();
        throw new Error(`Unexpected query: ${sql}`);
      });
      const out = await confirmSignup(f.db, token, { ip: null, userAgent: null });
      assert.deepEqual(out, { email, confirmed: [], alreadyConfirmed: !suppressed });
      assert.ok(!f.calls.some((c) => c.sql.includes("update public.alert_subscriptions")));
    }
  });

  await test("unsubscribe suppresses queued alerts and allows undo only for previously active rows", async () => {
    const f = fixture((sql) => {
      if (sql.includes("as direct")) return result([row]);
      if (sql.includes("update public.alert_subscriptions")) return result([{ id: "1", was: "active" }, { id: "2", was: "pending" }]);
      if (sql.includes("update public.alert_events")) return result();
      throw new Error(`Unexpected query: ${sql}`);
    });
    const out = await unsubscribe(f.db, token, "this");
    assert.equal(out?.stopped, 2);
    assert.equal(verify(out?.undoToken, "undo-unsubscribe"), `${email}|1`);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("update public.alert_subscriptions"))?.values, [email, ["1"]]);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("update public.alert_events"))?.values, [["1", "2"]]);
  });

  await test("stopping an owned subscription and suppressing an address remove queued and digest events", async () => {
    const handler = (sql: string) => {
      if (sql.includes("insert into public.suppressions")) return result();
      if (sql.includes("update public.alert_subscriptions")) return result([{ id: "7" }]);
      if (sql.includes("update public.alert_events")) return result();
      throw new Error(`Unexpected query: ${sql}`);
    };
    const stopped = fixture(handler);
    assert.equal(await stopOwnSubscription(stopped.db, email, 320193), 1);
    assert.deepEqual(stopped.calls.at(-1)?.values, [["7"]]);
    assert.match(stopped.calls.at(-1)?.sql ?? "", /status in \('queued', 'digest'\)/);
    const suppressed = fixture(handler);
    await suppressAddress(suppressed.db, email, "bounce", { code: 550 });
    assert.deepEqual(suppressed.calls.find((c) => c.sql.includes("insert into public.suppressions"))?.values, [email, "bounce", '{"code":550}']);
    assert.deepEqual(suppressed.calls.find((c) => c.sql.includes("update public.alert_events"))?.values, [["7"], "bounce"]);
    assert.equal(suppressed.calls.at(-1)?.sql, "commit");
  });

  await test("a failed subscription update rolls back and propagates the error", async () => {
    const failure = new Error("write failed");
    const f = fixture((sql) => {
      if (sql.includes("from public.suppressions")) return result();
      throw failure;
    });
    await assert.rejects(signUp(f.db, request), (error) => error === failure);
    assert.equal(f.calls.at(-1)?.sql, "rollback");
  });

  if (!finish("alert subscriptions unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("alert subscriptions unit tests could not run:", error);
  process.exit(1);
});
