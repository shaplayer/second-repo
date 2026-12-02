import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finish,test } from "../../scripts/testing";
import { currentFeedUrl,newYorkDate,parseCurrentFeed } from "../sec/current-feed";
import { documentsFromFolder,filingFolderUrl,filingIndexUrl,parseFilingIndexHtml,parseFolderJson,pickPressRelease,pickPrimary,rawXmlUrl } from "../sec/filing-index";
import { insiderSummary,parseForm4,plainName,plainTitle,roundMoney,sharePrice } from "../sec/form4";
import { companyAtomUrl,companyFactsUrl,newYorkClockToIso,parseCompanyAtom,parseSubmissions,submissionsUrl } from "../sec/submissions";
import { htmlToText,releaseTitle } from "../sec/text";

const fx = (name: string) => readFileSync(`lib/sec/fixtures/${name}`, "utf8");
const ARCHIVES = "https://www.sec.gov/Archives/edgar/data";

async function main() {
  await test("latest-filings feed: accession, company number, exact time, sections, roles", () => {
    assert.equal(currentFeedUrl(), "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=&company=&dateb=&owner=include&start=0&count=100&output=atom");
    assert.match(currentFeedUrl(200, 100), /&start=200&count=100&/);
    const entries = parseCurrentFeed(fx("current-feed.xml"));
    assert.equal(entries.length, 14, "15 entries in the file, one of them unreadable");
    assert.deepEqual(entries[0], {
      accession: "0009000001-26-000041",
      cik: 9000001,
      companyName: "NORTHWIND BIOTHERAPEUTICS, INC.",
      form: "8-K",
      role: "filer",
      acceptedAt: "2026-11-04T22:38:02.000Z",
      filedDate: "2026-11-04",
      items: ["8.01", "9.01"],
      indexUrl: `${ARCHIVES}/9000001/000900000126000041/0009000001-26-000041-index.htm`,
    });
    assert.equal(entries[1].role, "subject");
    assert.equal(entries[1].accession, entries[0].accession);
    assert.deepEqual(entries[2].items, ["2.02", "9.01"]);
    assert.equal(entries[2].acceptedAt, "2026-11-04T22:21:40.000Z");
    // An entry with no filing date and no accession number in its summary: both come from elsewhere.
    const fund = entries.find((e) => e.cik === 9999999)!;
    assert.equal(fund.accession, "0009999999-26-000001");
    assert.equal(fund.filedDate, "2026-11-04");
    assert.deepEqual(fund.items, ["3.02"]);
    // An insider trade is listed once for the person and once for the company.
    const trade = entries.filter((e) => e.accession === "0009100001-26-000004");
    assert.deepEqual(trade.map((e) => [e.role, e.cik, e.companyName, e.form]), [
      ["reporting", 9100001, "MARSH ELENA R", "4"],
      ["issuer", 9000002, "Halcyon Grid Systems Corp", "4"],
    ]);
    assert.equal(trade[1].indexUrl, `${ARCHIVES}/9000002/000910000126000004/0009100001-26-000004-index.htm`);
    const stake = entries.filter((e) => e.accession === "0009200001-26-000009");
    assert.deepEqual(stake.map((e) => [e.role, e.cik, e.form]), [["filed-by", 9200001, "SCHEDULE 13D"], ["subject", 9000003, "SCHEDULE 13D"]]);
    // Brackets, a dash and an ampersand in a company's name; a link written without the host.
    const kestrel = entries.find((e) => e.cik === 9000006)!;
    assert.equal(kestrel.companyName, "Kestrel & Finch (Holdings) Inc. - Class A");
    assert.equal(kestrel.form, "424B4");
    assert.equal(kestrel.indexUrl, `${ARCHIVES}/9000006/000900000626000005/0009000006-26-000005-index.htm`);
    // Accepted just before midnight in New York: the filing date is New York's, not London's.
    const late = entries.find((e) => e.form === "8-K/A")!;
    assert.equal(late.acceptedAt, "2026-11-04T04:58:10.000Z");
    assert.equal(late.filedDate, "2026-11-03");
    assert.deepEqual(late.items, ["5.02"]);
    assert.ok(entries.every((e) => e.indexUrl.startsWith("https://www.sec.gov/Archives/")));
  });

  await test("latest-filings feed: rubbish never throws", () => {
    assert.deepEqual(parseCurrentFeed(""), []);
    assert.deepEqual(parseCurrentFeed("<html><body>Request Rate Threshold Exceeded</body></html>"), []);
    assert.deepEqual(parseCurrentFeed("<feed><entry><title>8-K - X (1) (Filer)</title></entry><entry>"), []);
    const half = fx("current-feed.xml").slice(0, 1500);
    assert.equal(parseCurrentFeed(half).length, 2, "a feed cut off mid-entry still gives the whole entries");
  });

  await test("filing index: a company-news filing with a press release and pictures", () => {
    const docs = parseFilingIndexHtml(fx("index-8k-release.htm"));
    assert.deepEqual(docs.map((d) => [d.sequence, d.type, d.name]), [
      [1, "8-K", "hgrd-20261104.htm"],
      [2, "EX-99.1", "hgrd-ex991_q32026.htm"],
      [3, "EX-99.2", "hgrd-ex992_slides.htm"],
      [4, "GRAPHIC", "hgrd-logo.jpg"],
      [5, "GRAPHIC", "chart_001.jpg"],
      [null, "", "0009000002-26-000107.txt"],
    ]);
    // The "/ix?doc=" viewer prefix is gone, and the XBRL "Data Files" table is left out.
    assert.equal(docs[0].url, `${ARCHIVES}/9000002/000900000226000107/hgrd-20261104.htm`);
    assert.ok(docs.every((d) => d.url.startsWith("https://www.sec.gov/Archives/") && !d.url.includes("ix?doc")));
    assert.ok(!docs.some((d) => d.name.endsWith(".xsd") || d.type === "XML"));
    assert.equal(pickPrimary(docs, "8-K")!.name, "hgrd-20261104.htm");
    assert.equal(pickPrimary(docs, "8-K/A")!.name, "hgrd-20261104.htm");
    assert.equal(pickPressRelease(docs)!.url, `${ARCHIVES}/9000002/000900000226000107/hgrd-ex991_q32026.htm`);
    assert.equal(docs[1].description, "EX-99.1");
  });

  await test("filing index: no exhibits, capitals and single quotes in the markup", () => {
    const docs = parseFilingIndexHtml(fx("index-8k-plain.htm"));
    assert.deepEqual(docs.map((d) => [d.sequence, d.type, d.name]), [
      [1, "8-K", "bwpy_8k.htm"],
      [2, "EX-10.1", "bwpy_ex101.htm"],
      [null, "", "0009000005-26-000088.txt"],
    ]);
    assert.equal(pickPrimary(docs, "8-K")!.url, `${ARCHIVES}/9000005/000900000526000088/bwpy_8k.htm`);
    assert.equal(pickPressRelease(docs), null);
  });

  await test("filing index: a quarterly report shown through the inline viewer", () => {
    const docs = parseFilingIndexHtml(fx("index-10q.htm"));
    assert.equal(docs.length, 4);
    const main = pickPrimary(docs, "10-Q")!;
    assert.equal(main.url, `${ARCHIVES}/9000003/000900000326000012/cplm-20260930.htm`);
    assert.equal(main.type, "10-Q");
    assert.equal(pickPressRelease(docs), null);
  });

  await test("filing index: an insider trade's drawn page and its raw data file", () => {
    const docs = parseFilingIndexHtml(fx("index-form4.htm"));
    assert.deepEqual(docs.map((d) => d.name), ["xslF345X05/wk-form4_1730412345.xml", "wk-form4_1730412345.xml", "0009100001-26-000004.txt"]);
    const main = pickPrimary(docs, "4")!;
    assert.equal(main.url, `${ARCHIVES}/9000002/000910000126000004/xslF345X05/wk-form4_1730412345.xml`);
    assert.equal(rawXmlUrl(main), `${ARCHIVES}/9000002/000910000126000004/wk-form4_1730412345.xml`);
    assert.equal(rawXmlUrl(docs[1]), docs[1].url, "a raw file's address is left alone");
    assert.equal(rawXmlUrl({ url: `${ARCHIVES}/1/000000000126000001/xslF345X06/form4.xml` }), `${ARCHIVES}/1/000000000126000001/form4.xml`);
  });

  await test("press release choice: EX-99.1 first, then EX-99, EX-99.01, EX-99.2; readable files only", () => {
    const doc = (type: string, name: string) => ({ sequence: null, description: "", type, name, url: `${ARCHIVES}/1/000000000126000001/${name}` });
    const pick = (...d: ReturnType<typeof doc>[]) => pickPressRelease(d)?.name ?? null;
    assert.equal(pick(doc("EX-99.2", "b.htm"), doc("EX-99.1", "a.htm"), doc("EX-99", "c.htm")), "a.htm");
    assert.equal(pick(doc("EX-99.2", "b.htm"), doc("EX-99.01", "d.htm"), doc("EX-99", "c.htm")), "c.htm");
    assert.equal(pick(doc("EX-99.2", "b.htm"), doc("EX-99.01", "d.html")), "d.html");
    assert.equal(pick(doc("EX-99.3", "e.txt"), doc("EX-99.2", "b.htm")), "b.htm");
    assert.equal(pick(doc("EX-99.1", "a.pdf"), doc("EX-99.2", "b.htm")), "b.htm", "a PDF cannot be read as text");
    assert.equal(pick(doc("EX-99.1", "a.jpg")), null);
    assert.equal(pick(doc("EX-10.1", "x.htm"), doc("8-K", "y.htm"), doc("EX-101.SCH", "z.xsd")), null);
  });

  await test("folder listing: files, and the name-based guess used when the index page cannot be read", () => {
    const folder = filingFolderUrl(9000002, "0009000002-26-000107");
    assert.equal(folder, `${ARCHIVES}/9000002/000900000226000107/`);
    assert.equal(filingIndexUrl(9000002, "0009000002-26-000107"), `${folder}0009000002-26-000107-index.htm`);
    const files = parseFolderJson(JSON.parse(fx("folder-index.json")), folder);
    assert.equal(files.length, 10);
    assert.ok(files.every((f) => f.url === folder + f.name));
    assert.deepEqual(parseFolderJson({}, folder), []);
    assert.deepEqual(parseFolderJson({ directory: { item: [{ name: "../../etc/passwd" }, { name: "sub" }, { name: "ok.htm" }] } }, folder.slice(0, -1)), [
      { name: "ok.htm", url: folder + "ok.htm" },
    ]);
    const docs = documentsFromFolder(files, "8-K");
    assert.equal(pickPrimary(docs, "8-K")!.name, "hgrd-20261104.htm");
    assert.equal(pickPressRelease(docs)!.name, "hgrd-ex991_q32026.htm");
    const trade = documentsFromFolder([{ name: "0009100001-26-000004-index.html", url: "x" }, { name: "wk-form4_1.xml", url: `${folder}wk-form4_1.xml` }], "4");
    assert.equal(pickPrimary(trade, "4")!.name, "wk-form4_1.xml");
  });

  await test("htmlToText: a realistic press-release exhibit", () => {
    const text = htmlToText(fx("ex99-1-release.htm"));
    const lines = text.split("\n");
    assert.deepEqual(lines.slice(0, 5), [
      "Exhibit 99.1",
      "FOR IMMEDIATE RELEASE",
      "HALCYON GRID SYSTEMS CORP",
      "Halcyon Grid Systems Reports Record Third Quarter 2026 Revenue of $48.2 Million, Up 61% Year-Over-Year",
      "Raises full-year outlook; backlog grows to $310 million",
    ]);
    assert.match(lines[5], /^AUSTIN, Texas, Nov\. 4, 2026 \/PRNewswire\/ -- Halcyon Grid Systems Corp \(NYSE: HGRD\) \(“Halcyon” or the “Company”\)/);
    assert.match(text, /a year earlier — the Company’s highest quarterly revenue to date\./);
    assert.match(text, /“Demand from utilities & data-center developers hasn’t slowed\.”/, "&amp; and the Windows apostrophe &#146;");
    assert.match(text, /• Revenue of \$48\.2 million, up 61%\n• Gross margin of 27\.4%, up from 21\.0%\n• Net loss/);
    assert.ok(!/this must not appear|font-family|EX-99\.1|Document created|<|&nbsp;|&#/.test(text), "no script, style, title, comment, tag or entity left");
    assert.ok(!/ {2}| |\n\n/.test(text), "white space is collapsed");
  });

  await test("htmlToText: hidden inline-XBRL block, entities, odd input", () => {
    assert.equal(
      htmlToText("<html><body><ix:header><ix:hidden>0000320193 --09-26</ix:hidden></ix:header><div>Net sales&#160;were <b>&#36;94.9</b>&nbsp;billion &ndash; up 6%</div><p>O&rsquo;Brien &#x201C;said&#x201D; &lsquo;yes&rsquo;&hellip;</p></body></html>"),
      "Net sales were $94.9 billion – up 6%\nO’Brien “said” ‘yes’…",
    );
    assert.equal(htmlToText("AT&amp;T &lt;T&gt; &unknown; &#0; &#99999999;"), "AT&T <T> &unknown;");
    assert.equal(htmlToText(""), "");
    assert.equal(htmlToText(undefined as unknown as string), "");
    assert.equal(htmlToText("plain\r\n\r\n  text  "), "plain\ntext");
  });

  await test("releaseTitle: finds the headline, passes over letterhead, datelines and contacts", () => {
    const text = htmlToText(fx("ex99-1-release.htm"));
    assert.equal(
      releaseTitle(text, "Halcyon Grid Systems Corp"),
      "Halcyon Grid Systems Reports Record Third Quarter 2026 Revenue of $48.2 Million, Up 61% Year-Over-Year",
    );
    assert.equal(
      releaseTitle("Exhibit 99.1\nApple Inc.\nNEWS RELEASE\nCUPERTINO, Calif., Nov. 4, 2026\nContact: Jane Doe, (408) 555-0100\npress@apple.com\nApple reports fourth quarter results\nCUPERTINO, Calif. -- Apple today announced...", "Apple Inc."),
      "Apple reports fourth quarter results",
    );
    assert.equal(releaseTitle("EX-99.1\nFOR IMMEDIATE RELEASE\nNovember 4, 2026\nNORTHWIND BIOTHERAPEUTICS, INC.\nNORTHWIND ANNOUNCES POSITIVE PHASE 2 RESULTS\nMore text", "Northwind Biotherapeutics, Inc."), "NORTHWIND ANNOUNCES POSITIVE PHASE 2 RESULTS");
    // Nothing that reads like a headline before the body starts.
    assert.equal(releaseTitle("Exhibit 99.1\nFOR IMMEDIATE RELEASE\nACME CORP\nInvestor Relations: ir@acme.test", "Acme Corp"), null);
    assert.equal(
      releaseTitle(`Exhibit 99.1\nBOSTON, Nov. 04, 2026 (GLOBE NEWSWIRE) -- Northwind Biotherapeutics, Inc. (NASDAQ: NWBT), a clinical-stage company, today announced ${"results ".repeat(30)}\nA later line that looks like a headline`, "Northwind"),
      null,
    );
    // Shapes seen in a day of real filings (Nov 13, 2026). Each is how one real exhibit was laid out.
    const title = (html: string, company: string) => releaseTitle(htmlToText(html, { layout: true }), company);
    // The filing system's wrapper, and a headline that the filing software wrapped onto two source lines.
    assert.equal(
      title(`<DOCUMENT>\n<TYPE>EX-99.1\n<SEQUENCE>2\n<FILENAME>ex99-1.htm\n<DESCRIPTION>EX-99.1\n<TEXT>\n<HTML><BODY>
        <P><B>Exhibit\n99.1</B></P><P>&nbsp;</P>
        <P><FONT><B>NORTHWIND\nLtd. Announces Receipt of Exchange Notice of Trading Suspension</B></FONT></P><P>&nbsp;</P>
        <P>ALLEN,\nTexas &ndash; November 12, 2026 &ndash; Northwind Ltd. (NYSE American: NWBT) announced that it was notified.</P></BODY></HTML>\n</TEXT>\n</DOCUMENT>`, "NORTHWIND LTD."),
      "NORTHWIND Ltd. Announces Receipt of Exchange Notice of Trading Suspension",
    );
    // A headline set on two paragraphs, with an empty paragraph after it.
    assert.equal(
      title(`<p><b>FIRST HALCYON CORPORATION ANNOUNCES 11.8% INCREASE </b></p><p><b>IN QUARTERLY CASH DIVIDENDS</b></p><p>&nbsp;</p>
        <p>STRASBURG, Va., November 12, 2026 (GLOBE NEWSWIRE) -- First Halcyon Corporation announced a dividend.</p>`, "FIRST HALCYON CORP /VA/"),
      "FIRST HALCYON CORPORATION ANNOUNCES 11.8% INCREASE IN QUARTERLY CASH DIVIDENDS",
    );
    assert.equal(
      title(`<p><b>Halcyon Reports Third Quarter 2026 Financial Results and Provides Business</b></p><p><b>Update</b></p><p>&nbsp;</p><p><i>Revenue increased 18% year-over-year to $3.6 million</i></p>`, "Halcyon Ltd."),
      "Halcyon Reports Third Quarter 2026 Financial Results and Provides Business Update",
    );
    // A line break inside the headline's own paragraph; the sub-heading after it is not part of the headline.
    assert.equal(
      title(`<P><B>Halcyon Reports First Revenue of ~$1.0 Million and Announces $8.0 Million <BR> Funding Commitment From Its Chief Executive</B></P>
        <P><B><I>Third Quarter 2026 Highlights:</I></B></P>`, "Halcyon N.V."),
      "Halcyon Reports First Revenue of ~$1.0 Million and Announces $8.0 Million Funding Commitment From Its Chief Executive",
    );
    assert.equal(
      title(`<p><b>Halcyon Announces Q3 2026 Earnings Results</b></p><p><b>Revenue Up 163% Compared to Q3 2025 and Up 45% Compared to Q2 2026</b></p><p>&nbsp;</p>`, "Halcyon, Inc."),
      "Halcyon Announces Q3 2026 Earnings Results",
    );
    // Contacts above the headline: names, titles, credentials, the company's short name, phone numbers.
    assert.equal(
      title(`<p>Media Contact:</p><p>Investor Relations Contact:</p><p>&nbsp;</p><p>Andrea Duffy Michael J. Melnyk, CFA</p><p>Halcyon Halcyon</p><p>646-555-0141</p>
        <p>aduffy@halcyon.test</p><p>&nbsp;</p><p>Halcyon Announces CFO Transition</p><p>&nbsp;</p><p>Danielle Abrahamsen Appointed Interim Chief Financial Officer</p>`, "HALCYON GRID SYSTEMS INC"),
      "Halcyon Announces CFO Transition",
    );
    assert.equal(
      title(`<p>FOR IMMEDIATE RELEASE</p><p>CONTACTS:<br>LARA E. RAMSEY, PRESIDENT &amp; CEO<br>(540) 555-0150 lramsey@bank.test</p>
        <p>NORTHWIND BANKSHARES, INC. DECLARES SEMI-ANNUAL DIVIDEND</p>`, "NORTHWIND BANKSHARES INC"),
      "NORTHWIND BANKSHARES, INC. DECLARES SEMI-ANNUAL DIVIDEND",
    );
    // The company's name on one line and the rest of the headline on the next.
    assert.equal(
      title(`<p>EXHIBIT 99.1</p><p>&nbsp;</p><p>Friday, November 13, 2026<br>Contact:<br>Jason Long<br>Chief Financial Officer<br>(804) 555-0160</p><p>&nbsp;</p>
        <p>C&amp;F Financial Corporation<br>Announces Increase in Quarterly Dividend</p><p>&nbsp;</p><p>Toano, VA -- The Board of Directors has declared a dividend.</p>`, "C & F FINANCIAL CORP"),
      "C&F Financial Corporation Announces Increase in Quarterly Dividend",
    );
    // A postal address under the letterhead.
    assert.equal(
      title(`<p>HALCYON GRID<br>111 Congress Avenue, Suite 500<br>Austin, Texas 78701, United States</p><p>&nbsp;</p>
        <p>Halcyon Grid Issues Shareholder Letter from CEO, Rapha Zagury</p><p>AUSTIN, Texas — November 13, 2026 — Halcyon Grid Systems Corp today published its letter.</p>`, "Halcyon Grid Systems Corp"),
      "Halcyon Grid Issues Shareholder Letter from CEO, Rapha Zagury",
    );
    // A release filed as one run of text: the headline stands before the city in capitals.
    assert.equal(
      title(`<div>1 News Release Halcyon Announces Promotion of Bernard Lancaster to President OKLAHOMA CITY – November 13, 2026 – Halcyon Grid Systems Corp (“Halcyon” or the “Company”) (NASDAQ: HGRD) today announced the promotion of Bernard Lancaster from Chief Operating Officer to President, effective immediately, as part of its plan.</div>`, "Halcyon Grid Systems Corp"),
      "Halcyon Announces Promotion of Bernard Lancaster to President",
    );
    // A headline that mentions a date is not a dateline; a letter and a table of contents have no headline.
    assert.equal(
      title(`<p>Exhibit 99.1</p><p>&nbsp;</p><p>General Meeting of November 12, 2026: Quorum Not Met</p><p>&nbsp;</p><p>Notice of a second General Meeting on November 27, 2026</p>`, "Northwind SA"),
      "General Meeting of November 12, 2026: Quorum Not Met",
    );
    // Letterhead listing a group's companies, above the headline.
    assert.equal(
      title(`<p>The Halcyon Insurance Company n The Halcyon Indemnity Company The Halcyon Casualty Company n The Halcyon Specialty Underwriters Insurance Company</p>
        <p>&nbsp;</p><p>Halcyon Financial Corporation Declares Regular Quarterly Cash Dividend</p>`, "HALCYON FINANCIAL CORP"),
      "Halcyon Financial Corporation Declares Regular Quarterly Cash Dividend",
    );
    assert.equal(title(`<p>Exhibit 99.1</p><p>November 13, 2026</p><p>Dear Shareholder:</p><p>As we approach the holiday season we are grateful.</p><p>A Strong Year for Our Bank</p>`, "X Corp"), null);
    assert.equal(
      title(`<p>Exhibit 99.1</p><p>HALCYON CORPORATION</p><p>INDEX TO CONSOLIDATED FINANCIAL STATEMENTS</p><p>Unaudited Condensed Consolidated Financial Statements</p><p>Page</p>
        <p>Condensed Consolidated Statements of Financial Position as of September 30, 2026 1</p>`, "Halcyon Corp"),
      "Unaudited Condensed Consolidated Financial Statements",
    );
    // Stored text: the wrapper is gone, a line break in the page's source is a space, plain text keeps its lines.
    assert.equal(htmlToText("<DOCUMENT>\n<TYPE>EX-99.1\n<FILENAME>a.htm\n<TEXT>\n<html><body><p>One\ntwo</p><p>three<br>four</p></body></html>\n</TEXT>\n</DOCUMENT>"), "One two\nthree\nfour");
    assert.equal(htmlToText("First line\nSecond line"), "First line\nSecond line");
    assert.equal(releaseTitle("", "X"), null);
    assert.equal(releaseTitle("SHORT\nTOO SHORT\n12345 67890 12345 67890", "X"), null);
    assert.equal(releaseTitle("x".repeat(201) + "\nA headline that follows a very long line", "X"), "A headline that follows a very long line");
  });

  await test("insider trade: an open-market buy", () => {
    const f = parseForm4(fx("form4-buy.xml"));
    assert.equal(f.issuerCik, 9000002);
    assert.equal(f.issuerName, "Halcyon Grid Systems Corp");
    assert.deepEqual(f.trades, [
      { owner: "Elena R Marsh", role: "Chief Financial Officer", action: "bought", shares: 25000, price: 27.4, date: "2026-11-03" },
      { owner: "Elena R Marsh", role: "Chief Financial Officer", action: "bought", shares: 15000, price: 27.6667, date: "2026-11-04" },
    ]);
    assert.deepEqual(insiderSummary(f.trades), {
      headline: "Chief Financial Officer bought 40,000 shares",
      oneSentence: "The Chief Financial Officer bought about $1.1 million of stock on the open market.",
      bullets: [
        "Who: Elena R Marsh (Chief Financial Officer).",
        "Bought 40,000 shares at about $27.50 a share, about $1.1 million in total.",
        "This was an open-market trade, made at the market price.",
      ],
      whyItMatters: "Insiders buying with their own money is often read as a sign of confidence in the company.",
      tone: "Good news",
      importance: "High",
    });
  });

  await test("insider trade: a sale", () => {
    const f = parseForm4(fx("form4-sale.xml"));
    assert.equal(f.issuerCik, 320193);
    assert.deepEqual(f.trades.map((t) => [t.owner, t.role, t.action, t.shares, t.price, t.date]), [
      ["Timothy D Cook", "Director, Chief Executive Officer", "sold", 30000, 251.1, "2026-11-02"],
      ["Timothy D Cook", "Director, Chief Executive Officer", "sold", 20000, 252.35, "2026-11-02"],
    ]);
    assert.deepEqual(insiderSummary(f.trades), {
      headline: "Chief Executive Officer sold 50,000 shares",
      oneSentence: "The Chief Executive Officer sold about $12.6 million of stock on the open market.",
      bullets: [
        "Who: Timothy D Cook (Director, Chief Executive Officer).",
        "Sold 50,000 shares at about $251.60 a share, about $12.6 million in total.",
        "This was an open-market trade, made at the market price.",
      ],
      whyItMatters: "Insiders sell for many reasons, such as taxes or planned sales, so one sale is not a warning sign by itself.",
      tone: "Routine",
      importance: "Medium",
    });
  });

  await test("insider trade: an award (not an open-market trade)", () => {
    const f = parseForm4(fx("form4-award.xml"));
    assert.deepEqual(f.trades, [{ owner: "John P O'Brien Jr", role: "Director", action: "received", shares: 12500, price: null, date: "2026-10-15" }]);
    assert.deepEqual(insiderSummary(f.trades), {
      headline: "Director received 12,500 shares",
      oneSentence: "A director received 12,500 shares through an award or an option exercise, not an open-market trade.",
      bullets: [
        "Who: John P O'Brien Jr (Director).",
        "Received 12,500 shares.",
        "This was not an open-market trade: it came from a stock award, an option exercise, a gift or a similar transfer.",
      ],
      whyItMatters: "This is routine paperwork about an insider's stock awards.",
      tone: "Routine",
      importance: "Low",
    });
  });

  await test("insider trade: several people reporting together", () => {
    const f = parseForm4(fx("form4-multi-owner.xml"));
    assert.deepEqual(f.trades, [{ owner: "Ridgeback Capital LP and others", role: "10% owner", action: "bought", shares: 600000, price: 0.85, date: "2026-11-03" }]);
    assert.deepEqual(insiderSummary(f.trades), {
      headline: "Major shareholder bought 600,000 shares",
      oneSentence: "A major shareholder bought about $510,000 of stock on the open market.",
      bullets: [
        "Who: Ridgeback Capital LP and others (10% owner).",
        "Bought 600,000 shares at about $0.85 a share, about $510,000 in total.",
        "This was an open-market trade, made at the market price.",
      ],
      whyItMatters: "Insiders buying with their own money is often read as a sign of confidence in the company.",
      tone: "Good news",
      importance: "Medium",
    });
  });

  await test("insider trade: only options or awards changed (no share trades listed)", () => {
    const f = parseForm4(fx("form4-awards-only.xml"));
    assert.deepEqual(f.trades, []);
    assert.equal(f.owner, "Aiko Nakamura");
    assert.equal(f.role, "Senior Vice President & General Counsel");
    assert.equal(f.hasAwardChanges, true);
    assert.deepEqual(insiderSummary(f.trades, f), {
      headline: "An executive reported a change in their stock awards",
      oneSentence: "The Senior Vice President & General Counsel reported a change in their stock awards; no shares were bought or sold on the open market.",
      bullets: ["Who: Aiko Nakamura (Senior Vice President & General Counsel).", "No shares were bought or sold on the open market."],
      whyItMatters: "This is routine paperwork about an insider's stock awards.",
      tone: "Routine",
      importance: "Low",
    });
    assert.equal(insiderSummary([]).headline, "An insider reported a change in their stock awards");
    assert.deepEqual(insiderSummary([]).bullets, ["Who: a company insider.", "No shares were bought or sold on the open market."]);
  });

  await test("insider trade: mixed filings, wording rules and odd input", () => {
    const t = (action: "bought" | "sold" | "received" | "gave up", shares: number, price: number | null) => ({ owner: "Jane Doe", role: "Director", action, shares, price, date: null });
    const mixed = insiderSummary([t("received", 10000, null), t("gave up", 4200, 31.5), t("sold", 2000, 31.9)]);
    assert.equal(mixed.headline, "Director sold 2,000 shares");
    assert.deepEqual(mixed.bullets, [
      "Who: Jane Doe (Director).",
      "Sold 2,000 shares at about $31.90 a share, about $64,000 in total.",
      "Received 10,000 shares.",
      "Part was an open-market trade; the rest came from stock awards, option exercises or similar transfers.",
    ]);
    const both = insiderSummary([t("bought", 1000, 10), t("sold", 500, 12)]);
    assert.equal(both.headline, "Director bought and sold shares");
    assert.equal(both.tone, "Mixed");
    assert.equal(insiderSummary([t("bought", 100, null)]).oneSentence, "A director bought 100 shares on the open market.");
    assert.equal(insiderSummary([t("gave up", 4200, 31.5)]).headline, "Director gave up 4,200 shares");
    // Every summary: at most 12 words in the headline, 2 to 4 bullets, and no advice.
    const samples = [mixed, both, ...["form4-buy.xml", "form4-sale.xml", "form4-award.xml", "form4-multi-owner.xml", "form4-awards-only.xml"].map((n) => {
      const f = parseForm4(fx(n));
      return insiderSummary(f.trades, f);
    })];
    for (const s of samples) {
      assert.ok(s.headline.split(/\s+/).length <= 12, s.headline);
      assert.ok(s.bullets.length >= 2 && s.bullets.length <= 4, String(s.bullets.length));
      const all = [s.headline, s.oneSentence, s.whyItMatters, ...s.bullets].join(" ");
      assert.ok(!/\b(?:Buy|Sell)\b|\bshould\b|\brecommend|\bprice target\b/.test(all), all);
    }
    assert.deepEqual(parseForm4("not xml at all"), { issuerCik: null, issuerName: null, trades: [], owner: null, role: null, hasAwardChanges: false });
    assert.equal(plainName("COOK TIMOTHY D"), "Timothy D Cook");
    assert.equal(plainName("Musk Elon"), "Elon Musk");
    assert.equal(plainName("MCDONALD SARAH"), "Sarah McDonald");
    assert.equal(plainName("VANGUARD GROUP INC"), "Vanguard Group Inc");
    assert.equal(plainName("Berkshire Hathaway Inc"), "Berkshire Hathaway Inc");
    assert.equal(plainName("AT&amp;T PENSION TRUST"), "At&t Pension Trust");
    assert.equal(plainTitle("EVP & CFO"), "Executive Vice President & Chief Financial Officer");
    assert.equal(plainTitle("PRESIDENT AND CEO"), "President and Chief Executive Officer");
    assert.equal(plainTitle("Sr. VP, Sales"), "Senior Vice President, Sales");
    assert.equal(plainTitle("SVP, CHRO"), "Senior Vice President, CHRO");
    assert.deepEqual([1_100_300, 999_600, 849_600, 63_800, 4_321, 950.4, 2_400_000_000].map(roundMoney), ["$1.1 million", "$1 million", "$850,000", "$64,000", "$4,300", "$950", "$2.4 billion"]);
    assert.deepEqual([27.5, 251.6, 0.85, 0.0125, 1234.5].map(sharePrice), ["$27.50", "$251.60", "$0.85", "$0.0125", "$1,234.50"]);
  });

  await test("company record: a large company that is not an emerging growth company (Apple, real sample)", () => {
    assert.equal(submissionsUrl(320193), "https://data.sec.gov/submissions/CIK0000320193.json");
    assert.equal(companyFactsUrl(320193), "https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json");
    assert.equal(companyAtomUrl(320193), "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000320193&type=&dateb=&owner=include&count=100&output=atom");
    const s = parseSubmissions(JSON.parse(fx("submissions-320193.json")));
    assert.deepEqual(s.company, {
      name: "Apple Inc.",
      sic: "3571",
      sicDescription: "Electronic Computers",
      website: null,
      phone: "(408) 996-1010",
      fiscalYearEnd: "0926",
      city: "Cupertino",
      state: "CA",
      filerCategory: "Large accelerated filer",
      isEmergingGrowth: false,
      tickers: ["AAPL"],
      exchanges: ["Nasdaq"],
    });
    assert.equal(s.reportsAsInsider, false);
    assert.equal(s.recent.length, 120);
    assert.deepEqual(s.recent[1], {
      accession: "0001140361-26-042798",
      form: "8-K",
      filedDate: "2026-11-09",
      acceptance: "2026-11-09T21:30:40.000Z",
      items: ["8.01", "9.01"],
      primaryDocument: "ef20085077_8k.htm",
    });
    assert.deepEqual(s.recent[4].items, []);
    assert.equal(s.recent[4].primaryDocument, "xslF345X06/form4.xml");
  });

  await test("company record: an emerging growth company (Venyra, real sample)", () => {
    const s = parseSubmissions(JSON.parse(fx("submissions-2074652.json")));
    assert.equal(s.company.name, "Venyra Corp");
    assert.equal(s.company.isEmergingGrowth, true);
    assert.equal(s.company.filerCategory, "Non-accelerated filer | Smaller reporting company | Emerging growth company");
    assert.equal(s.company.fiscalYearEnd, "0430");
    assert.equal(s.company.city, "Valencia");
    assert.equal(s.company.state, "Spain", "a company outside the US has a country where the state would be");
    assert.deepEqual([s.company.tickers, s.company.exchanges], [["VNYR"], ["OTC"]]);
    assert.equal(s.recent.length, 15);
    assert.deepEqual(s.recent.find((f) => f.form === "EFFECT")!.items, [], 'an items field of ",," is no items');
    assert.throws(() => parseSubmissions({}), /Not an SEC company record/);
    assert.throws(() => parseSubmissions(null), /Not an SEC company record/);
    const bare = parseSubmissions({ name: "Bare Co", category: "<br>Emerging Growth Company", website: "www.bare.test", addresses: { business: { city: "ST. LOUIS", stateOrCountry: "MO" } } });
    assert.equal(bare.company.isEmergingGrowth, true);
    assert.equal(bare.company.filerCategory, "Emerging Growth Company");
    assert.equal(bare.company.website, "https://www.bare.test");
    assert.equal(bare.company.city, "St. Louis");
    assert.deepEqual(bare.recent, []);
  });

  await test("company feed: exact acceptance times by accession number; New York clock times", () => {
    const times = parseCompanyAtom(fx("company-atom-320193.xml"));
    assert.deepEqual([...times], [
      ["0001140361-26-042798", "2026-11-09T21:30:40.000Z"],
      ["0000320193-26-000026", "2026-11-03T23:05:15.000Z"],
      ["0000320193-26-000024", "2026-11-02T21:30:23.000Z"],
    ]);
    assert.equal(parseCompanyAtom("nothing here").size, 0);
    assert.equal(newYorkClockToIso("2026-11-04", 16), "2026-11-04T21:00:00.000Z", "winter: five hours behind");
    assert.equal(newYorkClockToIso("2026-07-06", 16), "2026-07-06T20:00:00.000Z", "summer: four hours behind");
    assert.equal(newYorkDate("2026-11-04T04:58:10.000Z"), "2026-11-03");
  });
  if (!finish("test-sec-parsers.ts")) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
