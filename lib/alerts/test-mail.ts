/** Unit tests for immediate sign-up and sign-in emails. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { QueryResult } from "pg";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { siteUrl } from "../config";
import type { EmailMessage, EmailProvider } from "../email";
import { LIMITS } from "../limits";
import { sendAlreadySubscribed, sendConfirmation, sendSignInLink } from "./mail";

const email = "reader@example.org";
const token = "a".repeat(43);
const visitor = "192.0.2.1";
const row = {
  id: "1", address: email, cik: null, ticker: null, company: null,
  categories: ["picks"], cadence: "instant", status: "pending", confirm_batch: "batch", via: "confirm",
};

function result(rows: Record<string, unknown>[] = []): QueryResult {
  return { command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows };
}

function fixture(options: {
  matched?: Record<string, unknown>[];
  waiting?: Record<string, unknown>[];
  suppressed?: boolean;
  limitBucket?: string;
  confirmationAllowed?: boolean;
} = {}) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const messages: EmailMessage[] = [];
  const db = fakeDb(async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("case when s.confirm_token = $1")) return result(options.matched ?? [row]);
    if (sql.includes("s.confirm_batch = $3")) return result(options.waiting ?? [row]);
    if (sql.includes("from public.suppressions")) return result(options.suppressed ? [{ "?column?": 1 }] : []);
    if (sql.includes("insert into public.rate_limits")) {
      const limit = Object.values(LIMITS).find((item) => item.bucket === values[0]);
      assert.ok(limit, `unexpected limit: ${values[0]}`);
      return result([{ hits: options.limitBucket === limit.bucket ? limit.max + 1 : 1 }]);
    }
    if (sql.includes("update public.alert_subscriptions")) return result(options.confirmationAllowed === false ? [] : [{ id: "1" }]);
    if (sql.includes("insert into public.login_tokens")) return result();
    throw new Error(`Unexpected query: ${sql}`);
  });
  const provider: EmailProvider = {
    name: "fake",
    configured: () => true,
    async send(message) {
      messages.push(message);
      return { id: "fake-id" };
    },
  };
  return { db, calls, messages, provider };
}

async function main() {
  console.log("alert mail unit tests");

  await test("confirmation sends the pending picks and companies with the confirmation link", async () => {
    const company = { ...row, id: "2", cik: "320193", ticker: "AAPL", company: "Apple Inc." };
    const f = fixture({ waiting: [row, company] });
    assert.equal(await sendConfirmation(f.db, token, { visitor, provider: f.provider }), "sent");
    assert.equal(f.messages.length, 1);
    const message = f.messages[0];
    assert.deepEqual(message.to, [email]);
    assert.match(message.subject, /Confirm/);
    assert.ok(message.text.includes(`${siteUrl()}/confirm?token=${token}`));
    assert.ok(message.html?.includes(`${siteUrl()}/confirm?token=${token}`));
    assert.match(message.text, /You asked for the free daily pick and alerts on \$AAPL\./);
    assert.match(message.html ?? "", /Yes, send me alerts/);
    assert.deepEqual(f.calls.filter((c) => c.sql.includes("public.rate_limits")).map((c) => c.values.slice(0, 2)), [
      [LIMITS.signupPerVisitor.bucket, visitor], [LIMITS.signupPerAddress.bucket, email],
    ]);
    assert.deepEqual(f.calls.at(-1)?.values, [token]);
    assert.match(f.calls.at(-1)?.sql ?? "", /confirm_sends/);
  });

  await test("invalid, missing and already-confirmed links send nothing", async () => {
    const invalid = fixture();
    assert.equal(await sendConfirmation(invalid.db, "short", { visitor, provider: invalid.provider }), "nothing-to-send");
    assert.equal(invalid.calls.length, 0);
    for (const options of [{ matched: [] }, { waiting: [] }]) {
      const f = fixture(options);
      assert.equal(await sendConfirmation(f.db, token, { visitor, provider: f.provider }), "nothing-to-send");
      assert.equal(f.messages.length, 0);
      assert.ok(!f.calls.some((c) => c.sql.includes("public.rate_limits")));
    }
  });

  await test("suppressed addresses receive no already-subscribed email", async () => {
    const f = fixture({ suppressed: true });
    assert.equal(await sendAlreadySubscribed(f.db, email, { visitor, provider: f.provider }), "nothing-to-send");
    assert.deepEqual(f.calls[0].values, [email]);
    assert.equal(f.calls.length, 1);
    assert.equal(f.messages.length, 0);
  });

  await test("already-subscribed email points to settings and uses unknown for a missing visitor", async () => {
    const f = fixture();
    assert.equal(await sendAlreadySubscribed(f.db, email, { visitor: null, provider: f.provider }), "sent");
    assert.equal(f.messages.length, 1);
    assert.deepEqual(f.messages[0].to, [email]);
    assert.ok(f.messages[0].text.includes(`${siteUrl()}/sign-in?next=/settings`));
    assert.ok(f.messages[0].html?.includes(`${siteUrl()}/sign-in?next=/settings`));
    assert.deepEqual(f.calls.filter((c) => c.sql.includes("public.rate_limits")).map((c) => c.values.slice(0, 2)), [
      [LIMITS.signupPerVisitor.bucket, "unknown"], [LIMITS.signupPerAddress.bucket, email],
    ]);
  });

  await test("visitor and address limits stop each kind of email before sending", async () => {
    const cases = [
      { limits: [LIMITS.signupPerVisitor, LIMITS.signupPerAddress], send: (f: ReturnType<typeof fixture>) => sendConfirmation(f.db, token, { visitor, provider: f.provider }) },
      { limits: [LIMITS.signupPerVisitor, LIMITS.signupPerAddress], send: (f: ReturnType<typeof fixture>) => sendAlreadySubscribed(f.db, email, { visitor, provider: f.provider }) },
      { limits: [LIMITS.signInPerVisitor, LIMITS.signInPerAddress], send: (f: ReturnType<typeof fixture>) => sendSignInLink(f.db, email, { visitor, provider: f.provider }) },
    ];
    for (const { limits, send } of cases) {
      for (const [index, limit] of limits.entries()) {
        const f = fixture({ limitBucket: limit.bucket });
        assert.equal(await send(f), "limited");
        assert.equal(f.messages.length, 0);
        assert.deepEqual(f.calls.filter((c) => c.sql.includes("public.rate_limits")).map((c) => c.values.slice(0, 2)),
          limits.slice(0, index + 1).map((item, i) => [item.bucket, i === 0 ? visitor : email]));
        assert.ok(!f.calls.some((c) => c.sql.includes("update public.alert_subscriptions") || c.sql.includes("insert into public.login_tokens")));
      }
    }
  });

  await test("confirmation's per-sign-up cap prevents delivery", async () => {
    const f = fixture({ confirmationAllowed: false });
    assert.equal(await sendConfirmation(f.db, token, { visitor, provider: f.provider }), "limited");
    assert.equal(f.messages.length, 0);
    assert.match(f.calls.at(-1)?.sql ?? "", /confirm_sends/);
  });

  await test("sign-in sends a one-time link and stores only its hash with the requested destination", async () => {
    const f = fixture();
    assert.equal(await sendSignInLink(f.db, email, { visitor, nextPath: "/settings", provider: f.provider }), "sent");
    assert.equal(f.messages.length, 1);
    assert.deepEqual(f.messages[0].to, [email]);
    const url = f.messages[0].text.match(/https?:\/\/\S+\/auth\/callback\?token=\S+/)?.[0];
    assert.ok(url);
    const sentToken = new URL(url).searchParams.get("token");
    assert.ok(sentToken);
    assert.ok(f.messages[0].html?.includes(url));
    assert.match(f.messages[0].text, /15 minutes/);
    const insert = f.calls.find((c) => c.sql.includes("insert into public.login_tokens"));
    assert.ok(insert);
    assert.deepEqual(insert.values, [createHash("sha256").update(sentToken).digest("hex"), email, "/settings", 15, visitor]);
  });

  await test("database and provider failures are propagated", async () => {
    const databaseError = new Error("database unavailable");
    const db = fakeDb(async () => { throw databaseError; });
    const f = fixture();
    await assert.rejects(sendSignInLink(db, email, { visitor, provider: f.provider }), (error) => error === databaseError);
    const providerError = new Error("mail unavailable");
    f.provider.send = async () => { throw providerError; };
    await assert.rejects(sendAlreadySubscribed(f.db, email, { visitor, provider: f.provider }), (error) => error === providerError);
  });

  if (!finish("alert mail unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("alert mail unit tests could not run:", error);
  process.exit(1);
});
