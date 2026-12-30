/**
 * Tests for summary prompts, parsing and document shortening.
 * Run with `npx tsx scripts/test-summaries.ts`.
 */
import assert from "node:assert/strict";
import { PROMPT_VERSION, SCHEMA, SummaryRefused, SYSTEM, type SummaryInput } from "../lib/summaries/common";
import { parseCompatibleSummary, parseOpenRouterSummaryJSON, parseSummaryJSON } from "../lib/summaries/parser";
import { userPrompt } from "../lib/summaries/claude";
import { MAX_DOCUMENT_CHARS, shorten } from "../lib/summaries/jobs";
import { finish, test } from "./testing";

const good = {
  one_sentence: "Sales grew 6% from a year ago.",
  bullets: ["Sales were $94 billion.", "Profit rose 8%."],
  tone: "Good news",
  importance: "High",
};
const parsedGood = {
  oneSentence: good.one_sentence, bullets: good.bullets, tone: good.tone, importance: good.importance,
};

async function main() {
  console.log("summary tests");

  await test("the prompt and answer format: plain English, no advice, no prices; a version number that changes with them", () => {
    assert.match(SYSTEM, /Do not tell the reader to buy, sell or hold/);
    assert.match(SYSTEM, /do not mention the stock price/);
    assert.match(SYSTEM, /Do not write a separate title or headline/);
    assert.deepEqual([...SCHEMA.required], ["one_sentence", "bullets", "tone", "importance"]);
    assert.deepEqual(Object.keys(SCHEMA.properties), [...SCHEMA.required]);
    assert.equal(PROMPT_VERSION, 3);
    const input: SummaryInput = { company: "Apple Inc.", ticker: "AAPL", typeLabel: "Quarterly report", formCode: "10-Q", text: "TEXT", shortened: true };
    const p = userPrompt(input);
    assert.match(p, /Company: Apple Inc\. \(AAPL\)/);
    assert.match(p, /Document: Quarterly report \(official form 10-Q\)/);
    assert.match(p, /only its main parts are included/);
    assert.ok(!userPrompt({ ...input, shortened: false, formCode: null }).includes("main parts"));
  });

  await test("what comes back is checked: unreadable, empty or advice-like answers are not kept", () => {
    assert.deepEqual(parseSummaryJSON(JSON.stringify(good)), parsedGood);
    assert.throws(() => parseSummaryJSON("not json"), SummaryRefused);
    assert.throws(() => parseSummaryJSON(JSON.stringify({ ...good, one_sentence: " " })), SummaryRefused);
    assert.throws(() => parseSummaryJSON(JSON.stringify({ ...good, one_sentence: "Investors should buy the stock now." })), /read like advice/);
    const odd = parseSummaryJSON(JSON.stringify({ ...good, tone: "Great", importance: "Huge", bullets: ["a", "b", "c", "d", "e", ""] }));
    assert.deepEqual([odd.tone, odd.importance, odd.bullets.length], ["Routine", "Medium", 4]);
  });

  await test("OpenRouter and Anthropic-compatible providers accept headline-free JSON", () => {
    const json = JSON.stringify(good);
    assert.deepEqual(parseOpenRouterSummaryJSON(json), parsedGood);
    assert.deepEqual(parseCompatibleSummary(` \n${json}`), parsedGood);
    assert.throws(() => parseCompatibleSummary("{This is not JSON. Do not treat it as prose.}"), SummaryRefused);
  });

  await test("plain-text summaries use the first meaningful sentence and skip Markdown section headings", () => {
    const parsed = parseCompatibleSummary(`**What the filing is about**

Kornit Digital filed a report with the U.S. regulator. The report covers the third quarter of 2026.

**Key performance numbers**
- Sales were $94 million.
- Profit rose 8%.

WHAT IT SAYS
- The company expects sales to grow next quarter.`);
    assert.deepEqual(
      [parsed.oneSentence, parsed.bullets],
      [
        "Kornit Digital filed a report with the U.S. regulator.",
        ["The report covers the third quarter of 2026.", "Sales were $94 million.", "Profit rose 8%.", "The company expects sales to grow next quarter."],
      ],
    );
    assert.deepEqual(parseCompatibleSummary("Sales grew."), { oneSentence: "Sales grew.", bullets: [], tone: "Routine", importance: "Low" });
    assert.throws(() => parseCompatibleSummary("**What the filing is about**"), SummaryRefused);
  });

  await test("a very long document keeps its opening and its results sections, and is marked as shortened", () => {
    const short = shorten("x".repeat(1000));
    assert.deepEqual([short.shortened, short.text.length], [false, 1000]);
    const long =
      "OPENING " + "a".repeat(200_000) + " Management's Discussion and Analysis of Financial Condition and Results MDNA-BODY " + "b".repeat(300_000) +
      " Consolidated Statements of Operations INCOME-BODY " + "c".repeat(300_000);
    const cut = shorten(long);
    assert.equal(cut.shortened, true);
    assert.ok(cut.text.length <= MAX_DOCUMENT_CHARS);
    for (const part of ["OPENING", "MDNA-BODY", "INCOME-BODY", "part of the document is left out"]) assert.ok(cut.text.includes(part), part);
  });

  if (!finish("summary tests")) process.exit(1);
}

main().catch((e) => {
  console.error("summary tests could not run:", (e as Error).message);
  process.exit(1);
});
