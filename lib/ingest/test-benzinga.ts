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
  if (!finish("test-benzinga.ts")) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
