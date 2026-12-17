import assert from "node:assert/strict";
import { GET } from "../../app/api/admin/email-metrics/route";
import { finish, test } from "../../scripts/testing";
import { getResendMetrics } from "./metrics";

const response = {
  start_date: "2026-12-01T00:00:00Z",
  end_date: "2026-12-07T23:59:59Z",
  totals: {
    sent: 100, delivered: 90, bounced: 3, failed: 2, complained: 1,
    unique_opened: 20, unique_clicked: 5, open_rate: 22.22, click_rate: 5.56,
  },
};

async function main() {
  await test("requests and validates account-wide metrics without returning credentials", async () => {
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin + url.pathname, "https://api.resend.com/emails/metrics");
      assert.match(url.searchParams.get("metrics") ?? "", /unique_opened/);
      assert.equal(url.searchParams.has("start_date"), false);
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer secret");
      assert.equal(init?.cache, "no-store");
      return Response.json(response);
    };
    const result = await getResendMetrics("secret", fetcher);
    assert.deepEqual(result.totals, response.totals);
    assert.ok(Number.isFinite(Date.parse(result.fetchedAt)));
    assert.equal(JSON.stringify(result).includes("secret"), false);
  });

  await test("accepts unavailable rates and rejects malformed or failed responses", async () => {
    const noRates = { ...response, totals: { ...response.totals, open_rate: null, click_rate: null } };
    const result = await getResendMetrics("secret", async () => Response.json(noRates));
    assert.equal(result.totals.open_rate, null);
    await assert.rejects(getResendMetrics("secret", async () => Response.json({ ...response, totals: {} })), /invalid metrics/);
    await assert.rejects(getResendMetrics("secret", async () => new Response("private response")), /invalid metrics JSON/);
    await assert.rejects(getResendMetrics("secret", async () => new Response("private response", { status: 429 })), /status 429/);
    await assert.rejects(getResendMetrics("secret", async () => { throw new Error("network unavailable"); }), /network unavailable/);
  });

  await test("the metrics route rejects unauthenticated requests before contacting Resend", async () => {
    const databaseUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const result = await GET();
      assert.equal(result.status, 401);
      assert.equal(result.headers.get("cache-control"), "no-store");
    } finally {
      if (databaseUrl !== undefined) process.env.DATABASE_URL = databaseUrl;
    }
  });

  if (!finish("email metrics")) process.exit(1);
}

void main();
