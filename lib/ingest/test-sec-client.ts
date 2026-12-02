import assert from "node:assert/strict";
import { finish,test } from "../../scripts/testing";
import { createSecClient,SEC_PAUSE_MS,SecHttpError } from "../sec/client";
import { SecUserAgentError } from "../sec/user-agent";

const UA = "Acme Research LLC sec-contact@acme-research.com";
type Call = { url: string; headers: Record<string, string>; at: number };
type Reply = Response | { status?: number; body?: string | Uint8Array; headers?: Record<string, string> } | Error;

/** A stand-in for fetch: answers from `reply`, records every call, never touches the network. */
function fakeFetch(reply: (url: string, n: number) => Reply | Promise<Reply>, clock: () => number = Date.now) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ url, headers, at: clock() });
    await Promise.resolve();
    const r = await reply(url, calls.length);
    if (r instanceof Error) throw r;
    if (r instanceof Response) return r;
    return new Response((r.body ?? "") as BodyInit, { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fn, calls };
}

/** A clock that only moves when something sleeps, so rate-limit tests take no real time. */
function fakeClock(start = 1_800_000_000_000) {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    advance: (ms: number) => void (t += ms),
    sleeps,
  };
}


async function main() {
  await test("refuses http and every host that is not the SEC's, before any request", async () => {
    const f = fakeFetch(() => ({ body: "x" }));
    const c = createSecClient({ userAgent: UA, fetch: f.fn });
    for (const url of [
      "http://www.sec.gov/Archives/edgar/data/1/x.htm",
      "https://example.com/feed",
      "https://sec.gov/Archives/x",
      "https://www.sec.gov.evil.example/Archives/x",
      "https://efts.sec.gov/LATEST/search-index?q=x",
      "https://user:pw@www.sec.gov/Archives/x",
      "https://www.sec.gov:8443/Archives/x",
      "ftp://www.sec.gov/x",
      "not a url",
    ]) {
      await assert.rejects(c.text(url), /https|SEC address|valid URL/, url);
      await assert.rejects(c.json(url), /https|SEC address|valid URL/, url);
    }
    assert.equal(f.calls.length, 0);
    assert.equal(await c.text("https://www.sec.gov/Archives/ok.htm"), "x");
    assert.equal(await c.text("https://data.sec.gov/submissions/CIK0000320193.json"), "x");
    assert.equal(f.calls.length, 2);
  });

  await test("never starts more than 8 requests in any rolling second (50 callers at once)", async () => {
    for (const asked of [undefined, 100, 8]) {
      const clock = fakeClock();
      const f = fakeFetch(() => ({ body: "ok" }), clock.now);
      const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep, maxPerSecond: asked });
      const urls = Array.from({ length: 50 }, (_, i) => `https://www.sec.gov/Archives/edgar/data/1/${i}.htm`);
      const bodies = await Promise.all(urls.map((u, i) => (i % 2 ? c.text(u) : c.json<string>(u).catch(() => "ok"))));
      assert.equal(bodies.length, 50);
      assert.equal(f.calls.length, 50);
      assert.equal(new Set(f.calls.map((x) => x.url)).size, 50);
      const starts = f.calls.map((x) => x.at);
      for (const s of starts) {
        const inWindow = starts.filter((t) => t >= s && t < s + 1000).length;
        assert.ok(inWindow <= 8, `${inWindow} requests started within one second (maxPerSecond: ${asked})`);
      }
      // 50 requests at 8 a second cannot finish in under six seconds.
      assert.ok(starts[49] - starts[0] >= 6000, `50 requests took only ${starts[49] - starts[0]} ms`);
      assert.equal(c.stats().requests, 50);
    }
  });

  await test("a lower limit is respected too", async () => {
    const clock = fakeClock();
    const f = fakeFetch(() => ({ body: "ok" }), clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep, maxPerSecond: 2 });
    await Promise.all(Array.from({ length: 9 }, (_, i) => c.text(`https://www.sec.gov/Archives/${i}`)));
    const starts = f.calls.map((x) => x.at);
    for (const s of starts) assert.ok(starts.filter((t) => t >= s && t < s + 1000).length <= 2);
  });

  await test("a 503 is retried and then succeeds; so is a network error", async () => {
    const clock = fakeClock();
    const f = fakeFetch((_, n) => (n === 1 ? { status: 503 } : n === 2 ? new TypeError("fetch failed") : { body: '{"ok":true}' }), clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep });
    assert.deepEqual(await c.json("https://data.sec.gov/submissions/CIK0000000001.json"), { ok: true });
    assert.equal(f.calls.length, 3);
    assert.deepEqual(c.stats(), { requests: 3, retries: 2, pausedUntil: null });
    // Back-off: about half a second, then about a second.
    assert.ok(clock.sleeps[0] >= 500 && clock.sleeps[0] < 800, `first wait ${clock.sleeps[0]}`);
    assert.ok(clock.sleeps[1] >= 1000 && clock.sleeps[1] < 1300, `second wait ${clock.sleeps[1]}`);
  });

  await test("a server that keeps failing is given up on after 3 retries", async () => {
    const clock = fakeClock();
    const f = fakeFetch(() => ({ status: 502 }), clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep });
    await assert.rejects(c.text("https://www.sec.gov/Archives/x"), (e: unknown) => e instanceof SecHttpError && e.status === 502 && e.url.endsWith("/x"));
    assert.equal(f.calls.length, 4);
    assert.equal(c.stats().retries, 3);
    assert.equal(c.stats().pausedUntil, null);
  });

  await test("a 403 stops every caller for 10 minutes and is not retried", async () => {
    const clock = fakeClock();
    const log: string[] = [];
    let blocked = true;
    const f = fakeFetch(() => (blocked ? { status: 403, body: "Undeclared Automated Tool" } : { body: "fine" }), clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep, log: (l) => log.push(l) });
    const t0 = clock.now();
    await assert.rejects(c.text("https://www.sec.gov/Archives/a"), (e: unknown) => e instanceof SecHttpError && e.status === 403);
    assert.equal(f.calls.length, 1, "the 403 was not retried");
    assert.equal(c.stats().retries, 0);
    assert.equal(c.stats().pausedUntil, t0 + SEC_PAUSE_MS);
    assert.equal(SEC_PAUSE_MS, 600_000);
    // Every other caller is refused at once, without a request, on both hosts.
    const others = await Promise.allSettled([
      c.text("https://www.sec.gov/Archives/b"),
      c.json("https://data.sec.gov/submissions/CIK0000000002.json"),
      ...Array.from({ length: 30 }, (_, i) => c.text(`https://www.sec.gov/Archives/c${i}`)),
    ]);
    for (const o of others) {
      assert.equal(o.status, "rejected");
      const e = (o as PromiseRejectedResult).reason;
      assert.ok(e instanceof SecHttpError && e.status === 403 && /paused until/.test(e.message), String(e));
    }
    assert.equal(f.calls.length, 1, "nothing was sent during the pause");
    assert.deepEqual(clock.sleeps, [], "nobody waited or slept: they were refused immediately");
    assert.equal(log.length, 1, "one clear line");
    assert.match(log[0], /403/);
    assert.match(log[0], /stopped until/);
    // Still paused one second before the end; working again after it.
    clock.advance(SEC_PAUSE_MS - 1000);
    await assert.rejects(c.text("https://www.sec.gov/Archives/d"), SecHttpError);
    assert.equal(f.calls.length, 1);
    clock.advance(1001);
    blocked = false;
    assert.equal(c.stats().pausedUntil, null);
    assert.equal(await c.text("https://www.sec.gov/Archives/e"), "fine");
    assert.equal(f.calls.length, 2);
  });

  await test("callers already waiting when the 403 arrives are refused too", async () => {
    const clock = fakeClock();
    const f = fakeFetch(() => ({ status: 403 }), clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep, log: () => {} });
    const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => c.text(`https://www.sec.gov/Archives/${i}`)));
    assert.ok(results.every((r) => r.status === "rejected" && r.reason instanceof SecHttpError));
    assert.ok(f.calls.length <= 8, `${f.calls.length} requests were sent; only the first second's worth may have started`);
  });

  await test("a 429 pauses too, for at least 10 minutes and for as long as Retry-After says", async () => {
    for (const [retryAfter, expected] of [[undefined, SEC_PAUSE_MS], ["30", SEC_PAUSE_MS], ["3600", 3_600_000]] as const) {
      const clock = fakeClock();
      const headers: Record<string, string> = retryAfter ? { "Retry-After": retryAfter } : {};
      const f = fakeFetch(() => ({ status: 429, headers }), clock.now);
      const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep, log: () => {} });
      const t0 = clock.now();
      await assert.rejects(c.text("https://www.sec.gov/Archives/a"), (e: unknown) => e instanceof SecHttpError && e.status === 429);
      assert.equal(f.calls.length, 1);
      assert.equal(c.stats().pausedUntil, t0 + expected);
    }
  });

  await test("a 404 is an error straight away: no retry, no pause", async () => {
    const clock = fakeClock();
    const f = fakeFetch(() => ({ status: 404 }), clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep });
    await assert.rejects(c.json("https://data.sec.gov/api/xbrl/companyfacts/CIK0000000009.json"), (e: unknown) => {
      return e instanceof SecHttpError && e.status === 404 && e.url === "https://data.sec.gov/api/xbrl/companyfacts/CIK0000000009.json";
    });
    assert.equal(f.calls.length, 1);
    assert.deepEqual(c.stats(), { requests: 1, retries: 0, pausedUntil: null });
    assert.deepEqual(clock.sleeps, []);
  });

  await test("the declared User-Agent is on every request, retries included", async () => {
    const clock = fakeClock();
    const f = fakeFetch((_, n) => (n % 3 === 0 ? { status: 500 } : { body: "{}" }), clock.now);
    const c = createSecClient({ userAgent: `  ${UA} `, fetch: f.fn, now: clock.now, sleep: clock.sleep });
    for (let i = 0; i < 7; i++) await (i % 2 ? c.text(`https://www.sec.gov/Archives/${i}`) : c.json(`https://data.sec.gov/x/${i}.json`));
    assert.ok(f.calls.length > 7);
    for (const call of f.calls) {
      assert.equal(call.headers["user-agent"], UA);
      assert.equal(call.headers["accept-encoding"], "gzip, deflate");
      assert.ok(call.headers.accept);
    }
    assert.match(f.calls.find((x) => x.url.endsWith(".json"))!.headers.accept, /application\/json/);
  });

  await test("a missing or placeholder SEC_USER_AGENT fails when the client is created", () => {
    const saved = process.env.SEC_USER_AGENT;
    const f = fakeFetch(() => ({ body: "x" }));
    try {
      delete process.env.SEC_USER_AGENT;
      assert.throws(() => createSecClient({ fetch: f.fn }), (e: unknown) => e instanceof SecUserAgentError && /SEC_USER_AGENT is not set/.test(e.message));
      process.env.SEC_USER_AGENT = "BigStocks admin@yourdomain.com";
      assert.throws(() => createSecClient({ fetch: f.fn }), /placeholder/);
      process.env.SEC_USER_AGENT = UA;
      assert.doesNotThrow(() => createSecClient({ fetch: f.fn }));
      assert.throws(() => createSecClient({ userAgent: "", fetch: f.fn }), SecUserAgentError);
      assert.throws(() => createSecClient({ userAgent: "Mozilla/5.0", fetch: f.fn }), SecUserAgentError);
    } finally {
      if (saved === undefined) delete process.env.SEC_USER_AGENT;
      else process.env.SEC_USER_AGENT = saved;
    }
    assert.equal(f.calls.length, 0);
  });

  await test("redirects are followed only while they stay on the SEC's hosts", async () => {
    const clock = fakeClock();
    const f = fakeFetch((url) => {
      if (url.endsWith("/moved")) return { status: 301, headers: { Location: "/Archives/new-place" } };
      if (url.endsWith("/new-place")) return { body: "arrived" };
      return { status: 302, headers: { Location: "https://elsewhere.example/x" } };
    }, clock.now);
    const c = createSecClient({ userAgent: UA, fetch: f.fn, now: clock.now, sleep: clock.sleep });
    assert.equal(await c.text("https://www.sec.gov/Archives/moved"), "arrived");
    assert.deepEqual(f.calls.map((x) => x.url), ["https://www.sec.gov/Archives/moved", "https://www.sec.gov/Archives/new-place"]);
    assert.equal(f.calls[1].headers["user-agent"], UA);
    await assert.rejects(c.text("https://www.sec.gov/Archives/away"), (e: unknown) => e instanceof SecHttpError && e.status === 302 && /not an SEC address/.test(e.message));
    assert.ok(!f.calls.some((x) => x.url.includes("elsewhere")));
    assert.equal(f.calls.length, 3, "a redirect that leaves the SEC is not followed and not retried");
  });

  await test("feeds in ISO-8859-1 are decoded as such; a bad JSON body is an error", async () => {
    const latin1 = Uint8Array.from(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1" ?><t>Société Générale</t>', "latin1"));
    const f = fakeFetch((url) => (url.endsWith("atom") ? { body: latin1 } : url.endsWith("utf8") ? { body: "café ’" } : { body: "<html>" }));
    const c = createSecClient({ userAgent: UA, fetch: f.fn });
    assert.match(await c.text("https://www.sec.gov/cgi-bin/browse-edgar?output=atom"), /Société Générale/);
    assert.equal(await c.text("https://www.sec.gov/Archives/utf8"), "café ’");
    await assert.rejects(c.json("https://data.sec.gov/x.json"), /not JSON/);
  });
  if (!finish("test-sec-client.ts")) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
