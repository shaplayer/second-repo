/** Pure tests for the email templates used by alerts. */
import assert from "node:assert/strict";
import type { FeedItem } from "../data/feed";
import { finish, test } from "../../scripts/testing";
import { alertEmail } from "./templates";

const item: FeedItem = {
  id: "f:0000320193-26-000018",
  kind: "filing",
  cik: 320193,
  ticker: "AAPL",
  company: "Apple Inc.",
  category: "earnings",
  typeLabel: "Quarterly report",
  formCode: "10-Q",
  items: [],
  sourceName: "SEC.gov",
  headline: "Quarterly results",
  publishedAt: "2026-11-20T12:00:00.000Z",
  path: "/filing/0000320193-26-000018",
  originalUrl: "https://www.sec.gov/Archives/edgar/data/320193/document.htm",
  summary: { kind: "ai", oneSentence: "Revenue increased.", bullets: ["Revenue increased."] },
  excerpt: null,
  canSummarize: true,
  cursor: "cursor",
};

async function main() {
  console.log("alert template tests");

  await test("alert template labels AI summaries, links the original, and escapes untrusted content", () => {
    const mail = alertEmail({
      item: { ...item, headline: "Results <script>alert(1)</script>" },
      footer: {
        siteUrl: "https://bigstocks.test",
        postalAddress: "1 Test Way",
        unsubscribeUrl: "https://bigstocks.test/unsubscribe?token=t",
      },
    });
    assert.match(mail.text, /AI-generated summary\. Can contain mistakes\./);
    assert.match(mail.text, /Read the original on SEC\.gov: https:\/\/www\.sec\.gov\/Archives\//);
    assert.match(mail.text, /Unsubscribe: https:\/\/bigstocks\.test\/unsubscribe\?token=t/);
    assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(mail.html, /<script/);
  });

  if (!finish("alert template tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("alert template tests could not run:", error);
  process.exit(1);
});
