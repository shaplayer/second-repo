/** Unit and fakeDB integration tests for lib/data/admin.ts. */
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { adminLoaders } from "./admin";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});
const pool = (handler: (sql: string, values: unknown[]) => Promise<ReturnType<typeof result>>) =>
  fakeDb(handler) as unknown as Pool;

async function main() {
  console.log("data admin unit tests");

  await test("admin counts, list size and job rows are loaded and mapped", async () => {
    const db = pool(async (sql) => {
      if (sql.includes("select (select count(*)")) return result([{ picks: "10", people: "20", pending: "3", queued: "4", sent: "5", failed: "1", summaries: "2" }]);
      if (sql.includes("from public.job_state")) return result([{
        job: "worker", last_success_at: new Date("2026-11-20T12:00:00Z"), last_error: null,
        last_error_at: null,
      }]);
      if (sql.includes("as picks from public.alert_subscriptions")) return result([{ picks: "10" }]);
      return result();
    });
    assert.deepEqual(await adminLoaders.counts(db), { picks: "10", people: "20", pending: "3", queued: "4", sent: "5", failed: "1", summaries: "2" });
    assert.equal((await adminLoaders["list-size"](db)), 10);
    assert.equal((await adminLoaders.jobs(db))[0].last_success_at, "2026-11-20T12:00:00.000Z");
  });

  await test("admin inquiries are mapped into ISO timestamps", async () => {
    const db = pool(async (sql) => {
      assert.match(sql, /from public\.inquiries/);
      return result([{ id: "1", name: "Jane", company: "Acme", ticker: "ACME", email: "j@example.org",
        phone: null, package: "bronze", message: "Hello", created_at: new Date("2026-11-20T12:00:00Z") }]);
    });
    assert.equal((await adminLoaders.inquiries(db))[0].created_at, "2026-11-20T12:00:00.000Z");
  });

  await test("admin config reports missing operational settings", async () => {
    const saved = { postal: process.env.COMPANY_POSTAL_ADDRESS, provider: process.env.EMAIL_PROVIDER, anthropic: process.env.ANTHROPIC_API_KEY, sms: process.env.SMS_ENABLED };
    delete process.env.COMPANY_POSTAL_ADDRESS;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.SMS_ENABLED;
    delete process.env.EMAIL_PROVIDER;
    try {
      const config = await adminLoaders.config();
      assert.equal(config.smsEnabled, false);
      assert.equal(config.problems.length, 3);
      assert.ok(config.problems.some((p) => p.includes("COMPANY_POSTAL_ADDRESS")));
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete (process.env as Record<string, string | undefined>)[key === "postal" ? "COMPANY_POSTAL_ADDRESS" : key === "provider" ? "EMAIL_PROVIDER" : key === "anthropic" ? "ANTHROPIC_API_KEY" : "SMS_ENABLED"];
        else (process.env as Record<string, string | undefined>)[key === "postal" ? "COMPANY_POSTAL_ADDRESS" : key === "provider" ? "EMAIL_PROVIDER" : key === "anthropic" ? "ANTHROPIC_API_KEY" : "SMS_ENABLED"] = value;
      }
    }
  });

  if (!finish("data admin unit tests")) process.exit(1);
}

main();
