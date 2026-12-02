/** Unit and fakeDB integration tests for lib/data/account.ts. */
import assert from "node:assert/strict";
import type { User } from "../auth/accounts";
import { alertCiks, followCompany, listMyStocks, setStockAlerts, unfollowCompany, watchlistCiks } from "./account";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});
const user: User = { id: "user-1", email: "reader@example.org", displayName: null, isAdmin: false };
const opts = { consentText: "Email me", source: "test", ip: "127.0.0.1", userAgent: "test" };

async function main() {
  console.log("data account unit tests");

  await test("followCompany adds and tracks a company, with optional alerts", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
      if (sql.includes("set_config('bigstocks.txn_probe'") || ["begin", "commit", "rollback"].includes(sql.trim().toLowerCase())) return result();
      if (sql.includes("suppressions")) return result();
      if (sql.includes("for update")) return result();
      if (sql.includes("insert into public.alert_subscriptions")) return result([{ id: "1" }]);
      return result();
    });
    await followCompany(db, user, 320193, opts);
    assert.ok(calls.some((c) => c.sql.includes("insert into public.watchlists")));
    assert.ok(calls.some((c) => c.sql.includes("update public.companies set tracked = true")));
    await followCompany(db, user, 320193, { ...opts, alerts: false });
  });

  await test("setStockAlerts and unfollow use the signed-in address", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("current_setting('bigstocks.txn_probe'")) return result([{ v: null }]);
      if (sql.includes("set_config('bigstocks.txn_probe'") || ["begin", "commit", "rollback"].includes(sql.trim().toLowerCase())) return result();
      if (sql.includes("suppressions")) return result();
      if (sql.includes("for update")) return result();
      if (sql.includes("insert into public.alert_subscriptions")) return result([{ id: "1" }]);
      return result();
    });
    await setStockAlerts(db, user, 320193, true, opts);
    await setStockAlerts(db, user, 320193, false, opts);
    await unfollowCompany(db, user, 320193);
    assert.ok(calls.some((c) => c.sql.includes("delete from public.watchlists") && c.values[0] === "user-1"));
  });

  await test("alertCiks and watchlistCiks return numeric CIK values", async () => {
    let query = 0;
    const db = fakeDb(async (_sql, values) => {
      query++;
      assert.deepEqual(values, query === 1 ? [user.email] : [user.id]);
      return result([{ cik: "320193" }, { cik: "789019" }]);
    });
    assert.deepEqual(await alertCiks(db, user.email), [320193, 789019]);
    assert.deepEqual(await watchlistCiks(db, user.id), [320193, 789019]);
  });

  await test("listMyStocks maps the snapshot and excludes fresh counts without a since date", async () => {
    let call = 0;
    const db = fakeDb(async (sql) => {
      call++;
      if (sql.includes("with mine as")) return result([{
        cik: "320193", ticker: "AAPL", name: "Apple Inc.", tv_symbol: "NASDAQ:AAPL",
        verdict: "Strong", alerts: true, fresh: "4",
      }]);
      return result([{
        kind: "f", ref: "0000320193-26-000018", at: "2026-11-21T12:00:00.000Z",
        at_exact: "2026-11-21T12:00:00.000000Z", cik: "320193", ticker: "AAPL", company: "Apple Inc.",
        listed: true, form: "10-K", items: null, category: "earnings", release_title: null,
        original_url: "https://www.sec.gov/Archives/test", source_key: "sec", source_name: "SEC.gov",
        can_summarize: true, s_kind: null, s_headline: null, s_one: null, s_bullets: null,
      }]);
    });
    const stocks = await listMyStocks(db, user);
    assert.equal(call, 2);
    assert.equal(stocks[0].cik, 320193);
    assert.equal(stocks[0].latest?.id, "f:0000320193-26-000018");
    assert.equal(stocks[0].fresh, 0);
  });

  if (!finish("data account unit tests")) process.exit(1);
}

main();
