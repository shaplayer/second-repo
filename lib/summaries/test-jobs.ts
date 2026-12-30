/** Tests for the summary queue using a fake database. Run with `npm test`. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type { Pool, QueryResult } from "pg";
import { parseSummaryJSON } from "./parser";
import { processSummaryJobs, requestSummary, SUMMARY_JOB_CHANNEL } from "./jobs";
import { PROMPT_VERSION, SummaryRefused, type SummaryInput, type SummaryOutput, type Summarizer } from "./common";
import { getFeedItem } from "../data/feed";
import type { SecClient } from "../sec/client";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";
import { runSummaryLoop } from "../../scripts/worker";

const AAPL = 320193;
const folder = (acc: string) => `https://www.sec.gov/Archives/edgar/data/${AAPL}/${acc.replace(/-/g, "")}`;
const good = {
  one_sentence: "Sales grew 6% from a year ago.",
  bullets: ["Sales were $94 billion.", "Profit rose 8%."],
  tone: "Good news",
  importance: "High",
};
const output: SummaryOutput = {
  ...parseSummaryJSON(JSON.stringify(good)),
  model: "claude-opus-5-5",
  inputTokens: 1200,
  outputTokens: 90,
};
const rowResult = (rows: Record<string, unknown>[] = []): QueryResult => ({
  command: "SELECT",
  rowCount: rows.length,
  oid: 0,
  fields: [],
  rows,
});

type Filing = {
  accession: string;
  form: string;
  primaryUrl: string;
  primaryDocument: string | null;
  category: string;
  items: string[];
  detailChecked: boolean;
  exhibit: string | null;
};

type Release = {
  id: string;
  bodyText: string | null;
  url: string;
  canSummarize: boolean;
};

type SummaryJob = {
  id: string;
  ref: string;
  kind: "filing" | "release";
  status: "queued" | "working" | "done" | "failed";
  attempts: number;
  ready: boolean;
  error: string | null;
};

function fakeSec(pages: Record<string, string>): SecClient & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async text(url: string) {
      asked.push(url);
      if (!(url in pages)) throw new Error(`404 ${url}`);
      return pages[url];
    },
    async json<T>(url: string) {
      return JSON.parse(await this.text(url)) as T;
    },
    stats: () => ({ requests: asked.length, retries: 0, pausedUntil: null }),
  };
}

function createFixture(onEnqueue: () => void = () => {}) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const filings = new Map<string, Filing>();
  const releases = new Map<string, Release>();
  const jobs = new Map<string, SummaryJob>();
  const summaries = new Map<string, Record<string, unknown>>();
  const rateLimits = new Map<string, number>();
  let nextJobId = 1;

  const db = fakeDb(async (sql, values) => {
    calls.push({ sql, values });
    const ref = String(values[0] ?? "");

    if (sql.includes("select f.form, f.index_url")) {
      const filing = filings.get(ref);
      return rowResult(filing ? [{
        form: filing.form,
        index_url: `${folder(ref)}/${ref}-index.htm`,
        primary_url: filing.primaryUrl,
        primary_document: filing.primaryDocument,
        category: filing.category,
        exhibit: filing.exhibit,
      }] : []);
    }

    if (sql.includes("from public.filings f join public.companies c")) {
      const filing = filings.get(ref);
      if (!filing) return rowResult();
      const summary = summaries.get(`f:${ref}`);
      return rowResult([{
        kind: "f",
        ref,
        at: "2026-01-01T12:00:00Z",
        at_exact: "2026-01-01T12:00:00.000000Z",
        cik: String(AAPL),
        ticker: "AAPL",
        company: "Apple Inc.",
        listed: true,
        form: filing.form,
        items: filing.items,
        category: filing.category,
        release_title: "Company update",
        original_url: filing.primaryUrl,
        source_key: "sec",
        source_name: "SEC.gov",
        can_summarize: true,
        s_kind: summary?.kind ?? null,
        s_headline: summary?.headline ?? null,
        s_one: summary?.one_sentence ?? null,
        s_bullets: summary?.bullets ?? null,
      }]);
    }

    if (sql.includes("from public.news n join public.news_sources src")) {
      const release = releases.get(ref);
      if (!release) return rowResult();
      const summary = summaries.get(`n:${ref}`);
      return rowResult([{
        kind: "n",
        ref,
        at: "2026-01-01T12:00:00Z",
        at_exact: "2026-01-01T12:00:00.000000Z",
        cik: String(AAPL),
        ticker: "AAPL",
        company: "Apple Inc.",
        listed: true,
        form: null,
        items: [],
        category: "press",
        release_title: "Apple announces",
        original_url: release.url,
        source_key: "prnewswire",
        source_name: "PR Newswire",
        can_summarize: release.canSummarize,
        s_kind: summary?.kind ?? null,
        s_headline: summary?.headline ?? null,
        s_one: summary?.one_sentence ?? null,
        s_bullets: summary?.bullets ?? null,
      }]);
    }

    if (sql.includes("detail_checked_at is not null as checked")) {
      return rowResult([{ checked: filings.get(ref)?.detailChecked ?? false }]);
    }

    if (sql.includes("body_text is not null as has_text")) {
      return rowResult([{ has_text: Boolean(releases.get(ref)?.bodyText) }]);
    }

    if (sql.startsWith("select status from public.summary_jobs")) {
      const column = sql.includes("where accession") ? "filing" : "release";
      const job = jobs.get(`${column}:${ref}`);
      return rowResult(job ? [{ status: job.status }] : []);
    }

    if (sql.startsWith("insert into public.rate_limits")) {
      const [bucket, key] = values.map(String);
      const limitKey = `${bucket}:${key}`;
      const hits = (rateLimits.get(limitKey) ?? 0) + 1;
      rateLimits.set(limitKey, hits);
      return rowResult([{ hits }]);
    }

    if (sql.startsWith("with queued as")) {
      const kind = sql.includes("(accession, reason)") ? "filing" : "release";
      const jobKey = `${kind}:${ref}`;
      if (!jobs.has(jobKey)) {
        jobs.set(jobKey, { id: String(nextJobId++), ref, kind, status: "queued", attempts: 0, ready: true, error: null });
        onEnqueue();
      }
      return rowResult();
    }

    if (sql.startsWith("update public.summary_jobs set status = 'queued'")) return rowResult();

    if (sql.startsWith("update public.summary_jobs j set status = 'working'")) {
      const job = [...jobs.values()].find((candidate) => candidate.status === "queued" && candidate.ready);
      if (!job) return rowResult();
      job.status = "working";
      job.attempts++;
      return rowResult([{
        id: job.id,
        accession: job.kind === "filing" ? job.ref : null,
        news_id: job.kind === "release" ? job.ref : null,
        attempts: job.attempts,
      }]);
    }

    if (sql.includes("select n.body_text, n.url, src.can_summarize as ok")) {
      const release = releases.get(ref);
      return rowResult(release ? [{
        body_text: release.bodyText,
        url: release.url,
        ok: release.canSummarize,
      }] : []);
    }

    if (sql.startsWith("update public.filings set primary_url")) {
      const filing = filings.get(ref);
      if (filing) {
        filing.primaryUrl = String(values[1]);
        filing.primaryDocument = String(values[2]);
      }
      return rowResult();
    }

    if (sql.startsWith("insert into public.summaries")) {
      const [
        accession, newsId, model, promptVersion, headline, oneSentence, bullets, tone, importance, category, sourceUrl,
        inputTokens, outputTokens,
      ] = values;
      const key = accession ? `f:${String(accession)}` : `n:${String(newsId)}`;
      summaries.set(key, {
        kind: "ai", model, prompt_version: promptVersion, headline, one_sentence: oneSentence, bullets, tone, importance,
        category, source_url: sourceUrl, input_tokens: inputTokens, output_tokens: outputTokens,
      });
      return rowResult();
    }

    if (sql.startsWith("update public.summary_jobs set status = $2")) {
      const [id, status, error] = values;
      const job = [...jobs.values()].find((candidate) => candidate.id === String(id));
      if (job) {
        job.status = String(status) as SummaryJob["status"];
        job.error = error === null ? null : String(error);
        job.ready = job.status === "queued" ? false : job.ready;
      }
      return rowResult();
    }

    if (sql.startsWith("update public.job_state") || sql.startsWith("insert into public.job_state")) return rowResult();
    if (sql.startsWith("listen ")) return rowResult();

    throw new Error(`Unexpected fake database query: ${sql}`);
  });

  return {
    db,
    calls,
    filings,
    jobs,
    summaries,
    releases,
    addFiling(accession: string, form: string, options: Partial<Pick<Filing, "primaryUrl" | "primaryDocument" | "category" | "items" | "detailChecked" | "exhibit">> = {}) {
      filings.set(accession, {
        accession,
        form,
        primaryUrl: options.primaryUrl ?? `${folder(accession)}/${accession}-index.htm`,
        primaryDocument: options.primaryDocument ?? null,
        category: options.category ?? (form === "4" ? "insider" : "earnings"),
        items: options.items ?? [],
        detailChecked: options.detailChecked ?? false,
        exhibit: options.exhibit ?? null,
      });
    },
    addRelease(id: string, options: Partial<Release> = {}) {
      releases.set(id, {
        id,
        bodyText: options.bodyText ?? null,
        url: options.url ?? "https://www.prnewswire.com/news-releases/a.html",
        canSummarize: options.canSummarize ?? false,
      });
    },
    makeQueuedJobsReady() {
      for (const job of jobs.values()) if (job.status === "queued") job.ready = true;
    },
  };
}

const queued = (fixture: ReturnType<typeof createFixture>) => [...fixture.jobs.values()].filter((job) => job.status === "queued");
const summaryOutput = (model = output.model): SummaryOutput => ({ ...output, model });
const successSummarizer: Summarizer = async () => summaryOutput();
const secUrl = (accession: string, document: string) => `${folder(accession)}/${document}`;

async function main() {
  console.log("summary job unit tests");

  await test("opening an item queues it once and reports missing items as unavailable", async () => {
    const f = createFixture();
    const accession = "0000320193-26-000201";
    f.addFiling(accession, "10-Q", { primaryDocument: "q.htm" });
    const visitor = { visitor: "203.0.113.5" };

    assert.deepEqual(await requestSummary(f.db, `f:${accession}`, visitor), { status: "pending" });
    assert.deepEqual(await requestSummary(f.db, `f:${accession}`, visitor), { status: "pending" });
    assert.equal(queued(f).length, 1);
    assert.equal((await requestSummary(f.db, "f:9999999999-26-000001", visitor)).status, "unavailable");
  });

  await test("the worker saves an AI summary without changing the item's title", async () => {
    const f = createFixture();
    const accession = "0000320193-26-000201";
    const url = secUrl(accession, "q.htm");
    f.addFiling(accession, "10-Q", { primaryUrl: url, primaryDocument: "q.htm" });
    const id = `f:${accession}`;
    const title = (await getFeedItem(f.db, id))?.headline;
    assert.equal(title, "Company update");
    await requestSummary(f.db, id, { visitor: "203.0.113.5" });
    const seen: SummaryInput[] = [];
    const summarizer: Summarizer = async (input) => {
      seen.push(input);
      return summaryOutput();
    };
    const sec = fakeSec({ [url]: `<html><body><p>${"Sales were $94 billion. ".repeat(20)}</p></body></html>` });

    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer }), { written: 1, failed: 0, retrying: 0 });
    assert.deepEqual(
      [seen[0].company, seen[0].ticker, seen[0].typeLabel, seen[0].formCode, seen[0].shortened],
      ["Apple Inc.", "AAPL", "Quarterly report", "10-Q", false],
    );
    assert.ok(seen[0].text.startsWith("Sales were $94 billion."));
    assert.deepEqual(f.summaries.get(id), {
      kind: "ai",
      model: "claude-opus-5-5",
      prompt_version: PROMPT_VERSION,
      headline: title,
      one_sentence: good.one_sentence,
      bullets: good.bullets,
      tone: good.tone,
      importance: good.importance,
      category: "earnings",
      source_url: url,
      input_tokens: 1200,
      output_tokens: 90,
    });
    const state = await requestSummary(f.db, id, { visitor: "203.0.113.5" });
    assert.equal(state.status, "ready");
    if (state.status === "ready") assert.deepEqual([state.item.headline, state.item.summary?.kind], [title, "ai"]);
    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer }), { written: 0, failed: 0, retrying: 0 });
  });

  await test("filings without a primary document use the filing index and include attached press releases", async () => {
    const f = createFixture();
    const accession = "0000320193-26-000202";
    const base = folder(accession);
    f.addFiling(accession, "8-K", {
      items: ["2.02"],
      exhibit: "PRESS RELEASE BODY " + "Revenue grew. ".repeat(30),
    });
    const indexUrl = `${base}/${accession}-index.htm`;
    const index = `<table class="tableFile" summary="Document Format Files"><tr><th>Seq</th><th>Description</th><th>Document</th><th>Type</th><th>Size</th></tr>
      <tr><td>1</td><td>8-K</td><td><a href="/ix?doc=/Archives/edgar/data/${AAPL}/${accession.replace(/-/g, "")}/main8k.htm">main8k.htm</a></td><td>8-K</td><td>1</td></tr>
      <tr><td>2</td><td>EX-99.1</td><td><a href="/Archives/edgar/data/${AAPL}/${accession.replace(/-/g, "")}/ex991.htm">ex991.htm</a></td><td>EX-99.1</td><td>1</td></tr></table>`;
    const sec = fakeSec({
      [indexUrl]: index,
      [`${base}/main8k.htm`]: "<p>COVER PAGE of the current report.</p>",
    });
    await requestSummary(f.db, `f:${accession}`, { visitor: "203.0.113.5" });
    let text = "";
    const summarizer: Summarizer = async (input) => {
      text = input.text;
      return summaryOutput();
    };

    assert.equal((await processSummaryJobs(f.db, sec, { summarizer })).written, 1);
    assert.ok(text.includes("COVER PAGE") && text.includes("=== Attached press release ===") && text.includes("PRESS RELEASE BODY"));
    assert.equal(f.filings.get(accession)?.primaryDocument, "main8k.htm");
    assert.ok(sec.asked.includes(indexUrl));
  });

  await test("transient failures retry, refusals are final, and jobs stop after three attempts", async () => {
    const f = createFixture();
    const failedAccession = "0000320193-26-000203";
    const refusedAccession = "0000320193-26-000204";
    const failedUrl = secUrl(failedAccession, "k.htm");
    const refusedUrl = secUrl(refusedAccession, "k.htm");
    f.addFiling(failedAccession, "10-K", { primaryUrl: failedUrl, primaryDocument: "k.htm" });
    f.addFiling(refusedAccession, "10-K", { primaryUrl: refusedUrl, primaryDocument: "k.htm" });
    await requestSummary(f.db, `f:${failedAccession}`, { visitor: "203.0.113.5" });
    const sec = fakeSec({
      [failedUrl]: "<p>" + "Annual results. ".repeat(40) + "</p>",
      [refusedUrl]: "<p>" + "Annual results. ".repeat(40) + "</p>",
    });
    const flaky: Summarizer = async () => { throw new Error("529 overloaded"); };

    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer: flaky, limit: 1 }), { written: 0, failed: 0, retrying: 1 });
    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer: flaky, limit: 1 }), { written: 0, failed: 0, retrying: 0 });
    f.makeQueuedJobsReady();
    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer: flaky, limit: 1 }), { written: 0, failed: 0, retrying: 1 });
    f.makeQueuedJobsReady();
    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer: flaky, limit: 1 }), { written: 0, failed: 1, retrying: 0 });
    assert.equal(f.jobs.get(`filing:${failedAccession}`)?.attempts, 3);
    assert.equal((await requestSummary(f.db, `f:${failedAccession}`, { visitor: "203.0.113.5" })).status, "unavailable");

    await requestSummary(f.db, `f:${refusedAccession}`, { visitor: "203.0.113.5" });
    const refuses: Summarizer = async () => { throw new SummaryRefused("Claude declined to summarize this document."); };
    assert.deepEqual(await processSummaryJobs(f.db, sec, { summarizer: refuses, limit: 1 }), { written: 0, failed: 1, retrying: 0 });
    assert.equal(f.jobs.get(`filing:${refusedAccession}`)?.status, "failed");
    assert.equal(f.summaries.size, 0);
  });

  await test("insider filings and sources that disallow summaries are never queued", async () => {
    const f = createFixture();
    const insider = "0000320193-26-000205";
    f.addFiling(insider, "4");
    assert.deepEqual(await requestSummary(f.db, `f:${insider}`, { visitor: "203.0.113.5" }), { status: "pending" });
    assert.equal(queued(f).length, 0);
    const filing = f.filings.get(insider);
    assert.ok(filing);
    filing.detailChecked = true;
    assert.equal((await requestSummary(f.db, `f:${insider}`, { visitor: "203.0.113.5" })).status, "unavailable");

    f.addRelease("17", { canSummarize: false });
    assert.equal((await requestSummary(f.db, "n:17", { visitor: "203.0.113.5" })).status, "unavailable");
    assert.equal(queued(f).length, 0);
  });

  await test("opening an item wakes an idle summary worker before its next poll", async () => {
    let notify = () => {};
    const f = createFixture(() => notify());
    const accession = "0000320193-26-000206";
    const url = secUrl(accession, "q.htm");
    f.addFiling(accession, "10-Q", { primaryUrl: url, primaryDocument: "q.htm" });
    const listener = Object.assign(new EventEmitter(), {
      async query(sql: string, values?: unknown[]) {
        return f.db.query(sql, values);
      },
      release() {},
    });
    notify = () => listener.emit("notification", { channel: SUMMARY_JOB_CHANNEL });
    const pool = {
      query: f.db.query.bind(f.db),
      connect: async () => listener,
      async end() {},
    } as unknown as Pool;
    const sec = fakeSec({ [url]: "<p>" + "Quarterly results. ".repeat(20) + "</p>" });
    const stop = new AbortController();
    let calls = 0;
    let releaseSummary!: () => void;
    const blocked = new Promise<void>((resolve) => { releaseSummary = resolve; });
    const loop = runSummaryLoop(pool, sec, stop.signal, {
      pollMs: 30_000,
      summarizer: async () => {
        calls++;
        await blocked;
        return summaryOutput("fake");
      },
    });
    const waitFor = async (condition: () => boolean, failure: string) => {
      const deadline = Date.now() + 3_000;
      while (!condition()) {
        assert.ok(Date.now() < deadline, failure);
        await sleep(20);
      }
    };

    try {
      await waitFor(
        () => f.calls.some(({ sql }) => sql.includes("set last_success_at = now()")),
        "the initial summary sweep did not complete",
      );
      assert.deepEqual(await requestSummary(f.db, `f:${accession}`, { visitor: "203.0.113.5" }), { status: "pending" });
      await waitFor(() => calls > 0, "the worker did not wake before its 30-second poll");
      assert.deepEqual(await requestSummary(f.db, `f:${accession}`, { visitor: "203.0.113.5" }), { status: "pending" });
    } finally {
      stop.abort();
      releaseSummary();
      await loop;
      await pool.end();
    }

    assert.equal(calls, 1);
    assert.equal((await requestSummary(f.db, `f:${accession}`, { visitor: "203.0.113.5" })).status, "ready");
  });

  await test("one visitor cannot queue more than forty summaries in an hour", async () => {
    const f = createFixture();
    let pending = 0;
    for (let i = 0; i < 45; i++) {
      const accession = `0000320193-26-${String(300 + i).padStart(6, "0")}`;
      f.addFiling(accession, "10-Q", { primaryDocument: "q.htm" });
      if ((await requestSummary(f.db, `f:${accession}`, { visitor: "198.51.100.77" })).status === "pending") pending++;
    }
    assert.equal(pending, 40);
    assert.equal(queued(f).length, 40);
  });

  if (!finish("summary job unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("summary job unit tests could not run:", error);
  process.exit(1);
});
