/** Unit tests for alert delivery using a fake database and email provider. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import type { EmailMessage, EmailProvider } from "../email";
import { INSIDER_HOLD_SECONDS, sendDigests, sendQueuedAlerts, STALE_AFTER_HOURS, SUMMARY_WAIT_SECONDS } from "./send";

const result = (rows: Record<string, unknown>[] = []) => ({ command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows });
const accession = (n: number) => `0000320193-26-${String(n).padStart(6, "0")}`;
const event = (id: string, extra: Record<string, unknown> = {}) => ({
  id, subscription_id: "10", item_type: "filing", item_ref: accession(1), attempts: 1,
  status: "active", address: "reader@example.org", unsubscribe_token: "unsub-token", cik: "320193", suppressed: false, batch_key: null, ...extra,
});
const pickId = "00000000-0000-4000-8000-000000000001";
const feedRow = (ref: string, category = "earnings") => ({
  kind: "f", ref, at: "2026-01-01T12:00:00Z", at_exact: "2026-01-01T12:00:00.000000Z",
  cik: "320193", ticker: "AAPL", company: "Apple Inc.", listed: true, form: category === "insider" ? "4" : "10-Q",
  items: [], category, release_title: "Company update", original_url: "https://example.org/filing",
  source_key: "sec", source_name: "SEC.gov", can_summarize: true, s_kind: null, s_headline: null, s_one: null, s_bullets: null,
});

function fixture(options: {
  claimed?: Record<string, unknown>[];
  category?: string;
  missing?: boolean;
  people?: Record<string, unknown>[];
  digestRows?: Record<string, unknown>[];
  sendError?: Error;
} = {}) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const sent: { message: EmailMessage; key: string | undefined }[] = [];
  const db = fakeDb(async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
    if (sql.includes("set_config('bigstocks.txn_probe'") || ["begin", "commit", "rollback"].includes(sql)) return result();
    if (sql.startsWith("with picked as")) return result(options.claimed ?? []);
    if (sql.includes("select distinct s.address")) return result(options.people ?? []);
    if (sql.includes("for update of e skip locked")) return result(options.digestRows ?? []);
    if (sql.includes("from public.filings f join public.companies")) return result(options.missing ? [] : [feedRow(String(values[0]), options.category)]);
    if (sql.includes("from public.news n join public.news_sources")) {
      return result(options.missing ? [] : [{ ...feedRow(String(values[0])), kind: "n", category: "press", source_key: "wire", source_name: "News Wire" }]);
    }
    if (sql.includes("from public.picks p where p.id = $1")) {
      return result(options.missing ? [] : [{
        id: pickId, ticker: "AAPL", company_name: "Apple Inc.", cik: "320193", kind: "sponsored",
        title: "Company update", why: "", posted_at: "2026-01-01T12:00:00Z", starts_at: "2026-01-01T12:00:00Z",
        sponsor: { payer: "Sponsor", amount: "$100", form: "cash" }, disclosure_text: null,
        source_url: null, owns_shares: false, ownership_note: null,
      }]);
    }
    if (sql.includes("insert into public.digests")) return result([{ id: "77" }]);
    if (sql.startsWith("update public.alert_events") || sql.startsWith("update public.digests")) return result();
    throw new Error(`Unexpected query: ${sql}`);
  });
  const provider: EmailProvider = {
    name: "console",
    configured: () => true,
    async send(message, opts) {
      sent.push({ message, key: opts?.idempotencyKey });
      if (options.sendError) throw options.sendError;
      return { id: "provider-id" };
    },
  };
  return { db, calls, sent, provider };
}

async function main() {
  console.log("alert sender unit tests");

  await test("setup failures prevent any database access", async () => {
    const f = fixture();
    f.provider.configured = () => false;
    await assert.rejects(sendQueuedAlerts(f.db, { provider: f.provider }), /not set up/);
    await assert.rejects(sendDigests(f.db, { provider: f.provider }), /not set up/);
    const previous = process.env.COMPANY_POSTAL_ADDRESS;
    try {
      delete process.env.COMPANY_POSTAL_ADDRESS;
      f.provider.configured = () => true;
      f.provider.name = "fake";
      await assert.rejects(sendQueuedAlerts(f.db, { provider: f.provider }), /COMPANY_POSTAL_ADDRESS/);
      await assert.rejects(sendDigests(f.db, { provider: f.provider }), /COMPANY_POSTAL_ADDRESS/);
    } finally {
      if (previous === undefined) delete process.env.COMPANY_POSTAL_ADDRESS;
      else process.env.COMPANY_POSTAL_ADDRESS = previous;
    }
    assert.equal(f.calls.length, 0);
  });

  await test("queued alerts recover stale claims, enforce wait times, and suppress blocked subscribers", async () => {
    const f = fixture({ claimed: [event("1", { status: "unsubscribed" }), event("2", { suppressed: true })] });
    assert.deepEqual(await sendQueuedAlerts(f.db, { provider: f.provider, limit: 5000 }), { sent: 0, failed: 0, retrying: 0, suppressed: 2 });
    assert.deepEqual(f.calls.find((c) => c.sql.includes("too old to send"))?.values, [STALE_AFTER_HOURS]);
    assert.deepEqual(f.calls.find((c) => c.sql.startsWith("with picked as"))?.values, [2000, SUMMARY_WAIT_SECONDS, INSIDER_HOLD_SECONDS]);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("not an active subscription at send time"))?.values, [["1", "2"]]);
    assert.equal(f.sent.length, 0);
  });

  await test("sends a filing with an idempotency key and unsubscribe headers", async () => {
    const f = fixture({ claimed: [event("1")] });
    assert.deepEqual(await sendQueuedAlerts(f.db, { provider: f.provider }), { sent: 1, failed: 0, retrying: 0, suppressed: 0 });
    assert.equal(f.sent[0].key, "bs-alert-1");
    assert.deepEqual(f.sent[0].message.to, ["reader@example.org"]);
    assert.match(f.sent[0].message.text, /Apple|AAPL/);
    assert.match(f.sent[0].message.headers?.["List-Unsubscribe"] ?? "", /\/api\/unsubscribe\?token=unsub-token/);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("provider_message_id = x.pid"))?.values, [["1"], ["provider-id"]]);
  });

  await test("news is looked up for each follower's company and sponsored picks include their disclosure", async () => {
    const f = fixture({ claimed: [
      event("1", { item_type: "news", item_ref: "42", cik: "320193" }),
      event("2", { item_type: "pick", item_ref: pickId, cik: null }),
    ] });
    assert.deepEqual(await sendQueuedAlerts(f.db, { provider: f.provider }), { sent: 2, failed: 0, retrying: 0, suppressed: 0 });
    assert.deepEqual(f.calls.find((c) => c.sql.includes("from public.news n join public.news_sources"))?.values, ["42", 320193]);
    assert.match(f.sent[0].message.text, /News Wire/);
    for (const word of ["Sponsor", "$100", "cash"]) assert.ok(f.sent[1].message.text.includes(word));
  });

  await test("batch providers receive one message per subscriber and failures retry the whole batch", async () => {
    const f = fixture({ claimed: [event("1"), event("2", { address: "other@example.org" })] });
    const batches: { messages: EmailMessage[]; key?: string }[] = [];
    f.provider.sendBatch = async (messages, options) => {
      batches.push({ messages, key: options?.idempotencyKey });
      return { ids: ["first", "second"] };
    };
    assert.equal((await sendQueuedAlerts(f.db, { provider: f.provider })).sent, 2);
    assert.deepEqual(batches[0].messages.map((message) => message.to), [["reader@example.org"], ["other@example.org"]]);
    assert.match(batches[0].key ?? "", /^bs-batch-/);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("provider_message_id = x.pid"))?.values, [["1", "2"], ["first", "second"]]);
    const failure = fixture({ claimed: [event("1"), event("2", { attempts: 5 })] });
    failure.provider.sendBatch = async () => { throw new Error("batch down"); };
    assert.deepEqual(await sendQueuedAlerts(failure.db, { provider: failure.provider }), { sent: 0, failed: 1, retrying: 1, suppressed: 0 });
    assert.deepEqual(failure.calls.filter((c) => c.sql.includes("next_attempt_at = now() + make_interval(mins")).map((c) => c.values), [
      ["1", "queued", "batch down", 1], ["2", "failed", "batch down", 60],
    ]);
  });

  await test("missing items fail without sending; delivery failures retry or give up based on attempts", async () => {
    const missing = fixture({ claimed: [event("1")], missing: true });
    assert.deepEqual(await sendQueuedAlerts(missing.db, { provider: missing.provider }), { sent: 0, failed: 1, retrying: 0, suppressed: 0 });
    assert.equal(missing.sent.length, 0);
    assert.deepEqual(missing.calls.find((c) => c.sql.includes("the item no longer exists"))?.values, ["1"]);
    const failed = fixture({ claimed: [event("2", { attempts: 1 }), event("3", { attempts: 5 })], sendError: new Error("mail down") });
    assert.deepEqual(await sendQueuedAlerts(failed.db, { provider: failed.provider }), { sent: 0, failed: 1, retrying: 1, suppressed: 0 });
    assert.deepEqual(failed.calls.filter((c) => c.sql.includes("next_attempt_at = now() + make_interval(mins")).map((c) => c.values), [
      ["2", "queued", "mail down", 1], ["3", "failed", "mail down", 60],
    ]);
  });

  await test("three insider filings are sent together with a stable burst key", async () => {
    const claimed = [event("3", { item_ref: accession(3) }), event("1", { item_ref: accession(1) }), event("2", { item_ref: accession(2) })];
    const f = fixture({ claimed, category: "insider" });
    assert.deepEqual(await sendQueuedAlerts(f.db, { provider: f.provider }), { sent: 3, failed: 0, retrying: 0, suppressed: 0 });
    const batchKey = "burst:10:1";
    assert.deepEqual(f.calls.find((c) => c.sql.includes("set batch_key = $2"))?.values, [["3", "1", "2"], batchKey]);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].key, `bs-burst-${createHash("sha256").update(batchKey).digest("hex").slice(0, 40)}`);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("provider_message_id = x.pid"))?.values, [["3", "1", "2"], ["provider-id", "provider-id", "provider-id"]]);
  });

  await test("daily summaries suppress blocked rows and send active rows as one digest", async () => {
    const f = fixture({ people: [{ address: "reader@example.org" }], digestRows: [event("1"), event("2", { status: "unsubscribed" })] });
    assert.deepEqual(await sendDigests(f.db, { provider: f.provider, limit: 0 }), { sent: 1, failed: 0, retrying: 0, suppressed: 1 });
    assert.deepEqual(f.calls.find((c) => c.sql.includes("select distinct s.address"))?.values, [1]);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("not an active subscription at send time"))?.values, [["2"]]);
    assert.equal(f.sent[0].key, "bs-digest-77");
    assert.match(f.sent[0].message.headers?.["List-Unsubscribe"] ?? "", /scope=stocks/);
    assert.deepEqual(f.calls.find((c) => c.sql.includes("digest_id = $2"))?.values, [["1"], "77"]);
  });

  await test("a failed digest is recorded while its events remain waiting", async () => {
    const f = fixture({ people: [{ address: "reader@example.org" }], digestRows: [event("1")], sendError: new Error("mail down") });
    assert.deepEqual(await sendDigests(f.db, { provider: f.provider }), { sent: 0, failed: 0, retrying: 1, suppressed: 0 });
    assert.deepEqual(f.calls.find((c) => c.sql.includes("update public.digests set status = 'failed'"))?.values, ["77", "mail down"]);
    assert.ok(!f.calls.some((c) => c.sql.includes("digest_id = $2")));
  });

  await test("a digest with no remaining items fails without sending", async () => {
    const f = fixture({ people: [{ address: "reader@example.org" }], digestRows: [event("1"), event("2")], missing: true });
    assert.deepEqual(await sendDigests(f.db, { provider: f.provider }), { sent: 0, failed: 2, retrying: 0, suppressed: 0 });
    assert.deepEqual(f.calls.find((c) => c.sql.includes("the items no longer exist"))?.values, [["1", "2"]]);
    assert.equal(f.sent.length, 0);
  });

  if (!finish("alert sender unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("alert sender unit tests could not run:", error);
  process.exit(1);
});
