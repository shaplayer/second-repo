/** Tests for account helpers. Run with `npm test`. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  clearExpiredAuth,
  consumeLoginToken,
  createLoginToken,
  createSession,
  destroyAllSessions,
  destroySession,
  getSessionUser,
  maskEmail,
  normalizeEmail,
  peekLoginToken,
  safeNextPath,
  signInVerifiedEmail,
} from "./accounts";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const pgResult = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT",
  rowCount: rows.length,
  oid: 0,
  fields: [],
  rows,
});

async function main() {
  console.log("account tests");

  await test("email addresses are normalized and masked; unsafe next paths are refused", () => {
    assert.equal(normalizeEmail("  Jane.Doe+x@Example.ORG "), "jane.doe+x@example.org");
    assert.equal(normalizeEmail("not an email"), null);
    assert.equal(normalizeEmail(42), null);
    assert.equal(maskEmail("jane@gmail.com"), "j•••@gmail.com");
    assert.equal(maskEmail("invalid"), "i•••@");
    assert.equal(safeNextPath("/my-stocks?x=1"), "/my-stocks?x=1");
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil", "my-stocks", "/a\nb"]) {
      assert.equal(safeNextPath(bad), null, bad);
    }
  });

  /**
   * Test createLoginToken
   */
  await test("login tokens are hashed and their options are stored safely", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return { command: "INSERT", rowCount: 1, oid: 0, fields: [], rows: [] };
    });

    const token = await createLoginToken(db, "jane@example.org", {
      nextPath: "/my-stocks",
      ip: "127.0.0.1",
    });
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /insert into public\.login_tokens\s*\(token_hash, email, next_path, expires_at, ip\)/i);
    assert.match(calls[0].sql, /now\(\) \+ make_interval\(mins => \$4\)/i);
    assert.deepEqual(calls[0].values, [
      createHash("sha256").update(token).digest("hex"),
      "jane@example.org",
      "/my-stocks",
      15,
      "127.0.0.1",
    ]);

    const unsafeToken = await createLoginToken(db, "jane@example.org", { nextPath: "//evil.example" });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].values, [
      createHash("sha256").update(unsafeToken).digest("hex"),
      "jane@example.org",
      null,
      15,
      null,
    ]);
  });

  await test("login token creation propagates database errors", async () => {
    const error = new Error("database unavailable");
    const db = fakeDb(async () => {
      throw error;
    });
    await assert.rejects(createLoginToken(db, "jane@example.org"), (actual) => actual === error);
  });

  await test("login tokens can be peeked without consuming them", async () => {
    let calls = 0;
    const token = "a".repeat(43);
    const db = fakeDb(async (_sql, values) => {
      calls++;
      assert.deepEqual(values, [createHash("sha256").update(token).digest("hex")]);
      return pgResult([{ email: "jane@example.org" }]);
    });

    assert.equal(await peekLoginToken(db, "short"), null);
    assert.equal(calls, 0);
    assert.deepEqual(await peekLoginToken(db, token), { email: "jane@example.org" });
    assert.equal(calls, 1);

    const missingDb = fakeDb(async () => pgResult());
    assert.equal(await peekLoginToken(missingDb, token), null);
  });

  await test("sign-in uses an existing account and creates a bounded session", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const user = { id: "user-1", email: "jane@example.org", display_name: "Jane", is_admin: false };
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.startsWith("select id::text")) return pgResult([user]);
      return pgResult();
    });

    const signedIn = await signInVerifiedEmail(db, user.email, {
      userAgent: "u".repeat(450),
      ip: "192.0.2.1",
    });

    assert.deepEqual(signedIn.user, {
      id: user.id,
      email: user.email,
      displayName: "Jane",
      isAdmin: false,
    });
    assert.match(signedIn.sessionToken, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(calls.length, 4);
    assert.match(calls[1].sql, /update public\.users set last_sign_in_at = now\(\)/i);
    assert.deepEqual(calls[1].values, [user.id]);
    assert.match(calls[2].sql, /update public\.alert_subscriptions set user_id = \$1/i);
    assert.deepEqual(calls[2].values, [user.id, user.email]);
    assert.match(calls[3].sql, /insert into public\.sessions \(id_hash, user_id, expires_at, user_agent, ip\)/i);
    assert.deepEqual(calls[3].values, [
      createHash("sha256").update(signedIn.sessionToken).digest("hex"),
      user.id,
      60,
      "u".repeat(400),
      "192.0.2.1",
    ]);
  });

  await test("sign-in creates a user and recovers when a concurrent sign-in wins", async () => {
    const user = { id: "user-2", email: "new@example.org", display_name: null, is_admin: false };
    for (const creationResult of [user, null]) {
      let selects = 0;
      const calls: string[] = [];
      const db = fakeDb(async (sql) => {
        calls.push(sql);
        if (sql.startsWith("select id::text")) {
          selects++;
          return selects === 1 || creationResult ? pgResult(selects === 1 ? [] : [user]) : pgResult([user]);
        }
        if (sql.startsWith("insert into public.users")) {
          return creationResult ? pgResult([user]) : pgResult();
        }
        return pgResult();
      });

      const signedIn = await signInVerifiedEmail(db, user.email);
      assert.deepEqual(signedIn.user, {
        id: user.id,
        email: user.email,
        displayName: null,
        isAdmin: false,
      });
      assert.equal(selects, creationResult ? 1 : 2);
      assert.match(signedIn.sessionToken, /^[A-Za-z0-9_-]{43}$/);
      assert.ok(calls.some((sql) => sql.startsWith("insert into public.users")));
    }
  });

  await test("sessions can be created with optional metadata", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return pgResult();
    });
    const token = await createSession(db, "user-3", { userAgent: null, ip: null });
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].values, [
      createHash("sha256").update(token).digest("hex"),
      "user-3",
      60,
      null,
      null,
    ]);
  });

  await test("login tokens are consumed once and return only a safe next path", async () => {
    const token = "b".repeat(43);
    const user = { id: "user-4", email: "jane@example.org", display_name: "Jane", is_admin: true };
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.startsWith("update public.login_tokens")) {
        return pgResult([{ email: user.email, next_path: "//evil.example" }]);
      }
      if (sql.startsWith("select id::text")) return pgResult([user]);
      return pgResult();
    });

    assert.equal(await consumeLoginToken(db, "invalid"), null);
    assert.equal(calls.length, 0);
    const consumed = await consumeLoginToken(db, token, { ip: "192.0.2.2" });
    assert.ok(consumed);
    assert.deepEqual(consumed.user, {
      id: user.id,
      email: user.email,
      displayName: "Jane",
      isAdmin: true,
    });
    assert.equal(consumed.nextPath, null);
    assert.equal(calls.length, 5);
    assert.match(calls[0].sql, /update public\.login_tokens set used_at = now\(\)/i);
    assert.deepEqual(calls[0].values, [createHash("sha256").update(token).digest("hex")]);
    assert.deepEqual(calls[4].values.slice(1), [user.id, 60, null, "192.0.2.2"]);

    const unavailableDb = fakeDb(async () => pgResult());
    assert.equal(await consumeLoginToken(unavailableDb, token), null);
  });

  await test("session lookups reject bad or missing tokens and refresh stale sessions", async () => {
    let calls = 0;
    const token = "c".repeat(43);
    const db = fakeDb(async (sql, values) => {
      calls++;
      if (sql.startsWith("select u.id::text")) {
        assert.deepEqual(values, [createHash("sha256").update(token).digest("hex")]);
        return pgResult([{
          id: "user-5",
          email: "jane@example.org",
          display_name: null,
          is_admin: false,
          stale: true,
        }]);
      }
      return pgResult();
    });

    assert.equal(await getSessionUser(db, null), null);
    assert.equal(await getSessionUser(db, "bad"), null);
    assert.equal(calls, 0);
    assert.deepEqual(await getSessionUser(db, token), {
      id: "user-5",
      email: "jane@example.org",
      displayName: null,
      isAdmin: false,
    });
    assert.equal(calls, 2);

    const freshDb = fakeDb(async () => pgResult([{
      id: "user-6",
      email: "fresh@example.org",
      display_name: "Fresh",
      is_admin: true,
      stale: false,
    }]));
    assert.deepEqual(await getSessionUser(freshDb, token), {
      id: "user-6",
      email: "fresh@example.org",
      displayName: "Fresh",
      isAdmin: true,
    });
    assert.equal(await getSessionUser(fakeDb(async () => pgResult()), token), null);
  });

  await test("sessions and expired authentication records can be cleared", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      return pgResult();
    });
    const token = "d".repeat(43);

    await destroySession(db, null);
    await destroySession(db, token);
    await destroyAllSessions(db, "user-7");
    await clearExpiredAuth(db);

    assert.equal(calls.length, 4);
    assert.match(calls[0].sql, /delete from public\.sessions where id_hash = \$1/i);
    assert.deepEqual(calls[0].values, [createHash("sha256").update(token).digest("hex")]);
    assert.match(calls[1].sql, /delete from public\.sessions where user_id = \$1/i);
    assert.deepEqual(calls[1].values, ["user-7"]);
    assert.match(calls[2].sql, /delete from public\.login_tokens where expires_at < now\(\) - interval '1 day'/i);
    assert.match(calls[3].sql, /delete from public\.sessions where expires_at < now\(\)/i);
  });

  if (!finish("account tests")) process.exit(1);
}

main().catch((error) => {
  console.error("account tests could not run:", (error as Error).message);
  process.exit(1);
});
