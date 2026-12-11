import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finish,test } from "../../scripts/testing";
import { fetchBenzingaNews,parseBenzingaNews,resetBenzingaBackoff } from "./benzinga";
import { benzingaHeadlineRejection, benzingaLanguageRejection } from "./benzinga-filters";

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


async function main() {
  await test("Benzinga headline filters identify the first rejection reason", () => {
    const cases = [
      ["Law firm announces class action against company", "law-firm-notice"],
      ["Analysts say buy shares of the company", "buy-sell"],
      ["Technology stocks are rising after the latest market news", "market-move"],
      ["Rising technology stocks lead the market", "market-move"],
      ["Company announces a new partnership", null],
      ["Company announces a $5 million partnership", null],
      ["Company launches a buyback program", null],
    ] as const;
    for (const [title, expected] of cases) {
      assert.equal(benzingaHeadlineRejection(title), expected, title);
    }
  });

  await test("Benzinga language filters distinguish foreign and insufficient text", () => {
    const title = "Company announces a new partnership";
    const english = "The company announced a partnership to expand its business and provide more services to customers across the United States.";
    const spanish = "La empresa anunció una nueva asociación para ampliar sus servicios y ofrecer más oportunidades a sus clientes en todo el país.";
    for (const [headline, body, expected] of [
      [title, english, null],
      [title, spanish, "language-other"],
      ["News", english, "language-unknown"],
      [title, "Short article", "language-unknown"],
    ] as const) {
      assert.equal(benzingaLanguageRejection(headline, body), expected);
    }
  });

  await test("Benzinga only deduplicates accepted articles and does not log rejected bodies", () => {
    const articles = JSON.parse(readFileSync("scripts/fixtures/benzinga-news-sample.json", "utf8")) as Record<string, unknown>[];
    const english = {
      ...articles[1],
      title: "Company announces a new partnership",
      body: "The company announced a partnership to expand its business and provide more services to customers across the United States.",
    };
    const rejectedBody = "Short article";
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => { warnings.push(message); };
    try {
      const items = parseBenzingaNews([
        { ...english, body: rejectedBody },
        english,
        { ...english, url: "https://www.benzinga.com/news/another-url" },
        { ...english, id: 987654321 },
      ]);
      assert.equal(items.length, 1, "rejected articles do not claim IDs or URLs; accepted duplicates are excluded");
      assert.ok(warnings.some((message) => message.includes("language-unknown")));
      assert.ok(warnings.every((message) => !message.includes(rejectedBody)));
    } finally {
      console.warn = warn;
    }
  });

  await test("Benzinga API articles: US ticker, publication time, and body are normalized", () => {
    const articles = JSON.parse(readFileSync("scripts/fixtures/benzinga-news-sample.json", "utf8")) as unknown;
    const items = parseBenzingaNews(articles);
    assert.ok(items.length > 0);
    const intel = items.find((item) => item.url === (articles as Record<string, unknown>[])[1].url);
    assert.ok(intel);
    assert.deepEqual(intel.tickers, ["INTC", "MSFT"]);
    assert.equal(intel.publishedAt, "2026-11-26T14:30:07.000Z");
    assert.ok(intel.description.length > 0 && !intel.description.includes("<p"));
    const example = (articles as Record<string, unknown>[])[2];
    const exampleArca = {
      ...example, title: "Company announces a new partnership", stocks: [{ name: "XLK", exchange: "ARCA" }],
    };
    const arca = parseBenzingaNews([exampleArca]);
    assert.ok(arca[0].tickers.includes("XLK"), "ARCA tickers are accepted");
    const quote = { ...exampleArca, url: "https://www.benzinga.com/quote/TEST" };
    assert.equal(parseBenzingaNews([quote]).length, 1);
    assert.deepEqual(parseBenzingaNews([{
      ...quote, title: "Technology stocks are rising after the latest market news",
    }]), [], "price-movement quote headlines are excluded");
    assert.ok(items.every((item) => item.usListed && item.url.startsWith("https://")));
    assert.deepEqual(parseBenzingaNews([]), []);
    assert.throws(() => parseBenzingaNews({ items: [] }), /not a news-item array/);
  });

  await test("Benzinga news requires English headlines and article text", () => {
    const articles = JSON.parse(readFileSync("scripts/fixtures/benzinga-news-sample.json", "utf8")) as Record<string, unknown>[];
    const english = {
      ...articles[1],
      title: "Company announces a new partnership",
      body: "<p>The company announced a partnership to expand its business and provide more services to customers across the United States.</p>",
      teaser: "",
    };
    const korean = "미국 정부는 새로운 계획을 발표하고 앞으로 더 많은 연구와 개발을 지원할 것이라고 설명했습니다.".repeat(2);
    const spanish = "La empresa anunció una nueva asociación para ampliar sus servicios y ofrecer más oportunidades a sus clientes en todo el país.";
    assert.equal(parseBenzingaNews([english]).length, 1);
    assert.deepEqual(parseBenzingaNews([{ ...english, title: korean }]), []);
    assert.deepEqual(parseBenzingaNews([{ ...english, body: korean }]), []);
    assert.deepEqual(parseBenzingaNews([{ ...english, title: spanish }]), []);
    assert.deepEqual(parseBenzingaNews([{ ...english, body: spanish }]), []);
    assert.deepEqual(parseBenzingaNews([{ ...english, title: "News" }]), []);
    assert.deepEqual(parseBenzingaNews([{ ...english, body: "" }]), []);
    assert.deepEqual(parseBenzingaNews([{ ...english, body: "Short article" }]), []);
    assert.equal(parseBenzingaNews([{ ...english, body: "", teaser: english.body }]).length, 1);
    const shortInterest = {
      ...english,
      title: "AbbVie Short Interest Rises, Remains Below August Peak",
      body: "<p>Short sellers added to their positions in the latest reporting period. The number of shares sold short remains below the August peak, according to the latest report.</p>",
    };
    assert.equal(parseBenzingaNews([shortInterest]).length, 1, "English headline mistaken for Scots is accepted");
    assert.deepEqual(parseBenzingaNews([{ ...shortInterest, body: spanish }]), [], "the body must still be English");
    assert.deepEqual(parseBenzingaNews([{ ...shortInterest, body: "Short article" }]), [], "the body must still be long enough");
    for (const index of [0, 5, 7, 10]) {
      assert.equal(parseBenzingaNews([articles[index]]).length, 1, `English fixture ${index} is accepted`);
    }
    const french = "L’entreprise annonce un nouveau partenariat pour développer ses activités aux États-Unis";
    assert.deepEqual(parseBenzingaNews([{ ...english, title: french }]), []);
  });

  await test("Benzinga API client uses the configured GET query and does not expose the token in errors", async () => {
    resetBenzingaBackoff();
    const fixture = readFileSync("scripts/fixtures/benzinga-news-sample.json", "utf8");
    const good = fakeFetch(() => ({ body: fixture, headers: { "content-type": "application/json" } }));
    const items = await fetchBenzingaNews({ fetch: good.fn, token: "test-benzinga-token" });
    assert.ok(items.length > 0);
    const request = new URL(good.calls[0].url);
    assert.equal(request.origin + request.pathname, "https://api.benzinga.com/api/v2/news");
    assert.deepEqual(Object.fromEntries(request.searchParams), {
      pageSize: "20",
      displayOutput: "full",
      topic_group_by: "or",
      sort: "created:desc",
      token: "test-benzinga-token",
    });
    assert.equal(good.calls[0].headers.accept, "application/json");

    const korean = "미국 정부는 새로운 계획을 발표하고 앞으로 더 많은 연구와 개발을 지원할 것이라고 설명했습니다.".repeat(2);
    const foreign = fakeFetch(() => ({ body: JSON.stringify([{ ...JSON.parse(fixture)[1], title: korean, body: korean }]) }));
    assert.deepEqual(await fetchBenzingaNews({ fetch: foreign.fn, token: "test-benzinga-token" }), []);

    await assert.rejects(fetchBenzingaNews({ fetch: good.fn, token: "" }), /BENZINGA_API_TOKEN is required/);
    assert.equal(good.calls.length, 1, "missing token fails before network access");

    const unauthorized = fakeFetch(() => ({ status: 401 }));
    await assert.rejects(
      fetchBenzingaNews({ fetch: unauthorized.fn, token: "test-benzinga-token" }),
      (error: unknown) => error instanceof Error && /HTTP 401/.test(error.message) && !error.message.includes("test-benzinga-token"),
    );
    const refused = fakeFetch(() => ({ status: 429 }));
    await assert.rejects(fetchBenzingaNews({ fetch: refused.fn, token: "test-benzinga-token", now: () => 1_000 }), /429/);
    await assert.rejects(fetchBenzingaNews({ fetch: refused.fn, token: "test-benzinga-token", now: () => 2_000 }), /backing off/);
    assert.equal(refused.calls.length, 1);
    resetBenzingaBackoff();
  });
  if (!finish("test-benzinga.ts")) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
