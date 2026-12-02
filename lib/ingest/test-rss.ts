import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finish,test } from "../../scripts/testing";
import { extractTicker,isLawFirmNotice,parsePressRss } from "./rss";

const fx = (name: string) => readFileSync(`lib/sec/fixtures/${name}`, "utf8");

async function main() {
  await test("newswire feed: tickers, and markets outside the US kept apart", () => {
    const items = parsePressRss(fx("press-rss.xml"));
    assert.deepEqual(items.map((i) => i.ticker), ["NWBT", "HGRD", "CPLMF", "BWPY", "VORB", "SLVP"], "the item that names no ticker is left out");
    assert.equal(items[0].title, "Northwind Biotherapeutics Announces Positive Topline Phase 2 Results for NW-210 in Rare Liver Disease");
    assert.equal(items[0].publishedAt, "2026-11-04T22:41:00.000Z");
    assert.equal(items[0].company, "Northwind Biotherapeutics, Inc.");
    assert.ok(items.every((i) => i.usListed && i.url.startsWith("https://")));
    assert.equal(extractTicker("Northwind Biotherapeutics, Inc. (NASDAQ: NWBT), a clinical-stage company"), "NWBT");
    assert.equal(extractTicker("Berkshire Hathaway (NYSE: BRK.B) said"), "BRK.B");
    assert.equal(extractTicker("Northwind (Nasdaq:NWBT) today"), "NWBT");
    assert.equal(extractTicker("Acme (NYSE Arca: ACMX) today"), "ACMX");
    assert.equal(extractTicker("Foo Corp. (Nasdaq Capital Market: FOOX)"), "FOOX");
    assert.equal(extractTicker("Maple Gold (TSX: MPL) (NYSE American: MPLG)"), "MPLG", "the US listing wins");
    assert.equal(extractTicker("no ticker here: ABC"), null);
    const odd = parsePressRss(`<rss><channel>
      <item><title>Maple Gold (TSXV: HGRD) drills</title><link>https://wire.test/a</link><pubDate>Wed, 04 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title>Insecure link (NYSE: HGRD)</title><link>http://wire.test/b</link><pubDate>Wed, 04 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title></title><link>https://wire.test/c</link><description>(NYSE: HGRD)</description><pubDate>Wed, 04 Nov 2026 10:00:00 GMT</pubDate></item>
      <item><title>No time (NYSE: HGRD)</title><link>https://wire.test/d</link></item>
    </channel></rss>`);
    assert.deepEqual(odd.map((i) => [i.url, i.ticker, i.usListed]), [["https://wire.test/a", "HGRD", false]]);
    // A link written as http is kept as https (Business Wire); a law firm's notice about a company is not company news.
    const wire = parsePressRss(`<rss><channel>
      <item><title>Cloudflare&amp;apos;s Platform Placed in 2026 Report</title><pubDate>Fri, 13 Nov 2026 14:00:00 UT</pubDate>
        <description>SAN FRANCISCO--(BUSINESS WIRE)--Cloudflare, Inc. (NYSE: NET), the connectivity cloud company, today announced.</description>
        <link>http://www.businesswire.com/news/home/20261113819679/en/Cloudflare</link></item>
      <item><title>SHAREHOLDER ALERT: Bronstein, Gewirtz &amp; Grossman, LLC Announces Class Action Against NVIDIA Corporation</title>
        <pubDate>Fri, 13 Nov 2026 14:00:00 GMT</pubDate><description>Notice to investors of NVIDIA (NASDAQ: NVDA).</description>
        <link>https://www.prnewswire.com/news-releases/alert-1.html</link></item>
    </channel></rss>`);
    assert.equal(wire[0]?.title, "Cloudflare's Platform Placed in 2026 Report");
    assert.deepEqual(wire.map((w) => [w.ticker, w.url, w.publishedAt]), [["NET", "https://www.businesswire.com/news/home/20261113819679/en/Cloudflare", "2026-11-13T14:00:00.000Z"]]);
    for (const t of [
      "BETR 1-WEEK DEADLINE ALERT: Better Home & Finance Holding Company Investors with Substantial Losses Encouraged to Contact Hagens Berman Before Nov. 20th Deadline in Securities Class Action",
      "Pomerantz LLP Investigates Claims On Behalf of Investors of Acme Corp",
      "Rosen Law Firm Encourages Acme Corp Investors to Inquire About Securities Investigation",
      "Levi & Korsinsky Reminds Acme Shareholders of the December 1 Deadline",
      "INVESTOR ALERT: Acme Corp",
      "Acme Insurance (ACME) Reveals Prior Financial Statements Unreliable, Stock Tumbles 15% – Investigation Opened by Hagens Berman",
      "Kirby McInerney LLP Announces Investigation of Acme Corp",
    ]) assert.equal(isLawFirmNotice(t), true, t);
    for (const t of [
      "Acme Corp Reports Third Quarter 2026 Results", "Acme Corp Reminds Shareholders to Vote at the Annual Meeting",
      "Acme Announces Investor Day", "Acme Completes Acquisition of Beta Law Technology", "Acme Corp Announces Settlement of Patent Lawsuit",
    ]) assert.equal(isLawFirmNotice(t), false, t);
    assert.deepEqual(parsePressRss("<html>403 Forbidden</html>"), []);
    assert.deepEqual(parsePressRss(""), []);
  });
  if (!finish("test-rss.ts")) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
