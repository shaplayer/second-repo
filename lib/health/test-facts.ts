/** Pure fact-normalization and low-level scoring tests for lib/health/facts.ts and score.ts. */
import assert from "node:assert/strict";
import { finish, test } from "../../scripts/testing";
import {
  areConsecutive, bestSeries, dedupeDurations, dedupeInstants, instantAt, liquidFunds, openFacts, quarterlySeries,
  trailingTwelveMonths, yearAgo, yearTolerance,
} from "./facts";
import {
  NET_INCOME_TAGS, firstReportFiled, isBlankCheck, isFund, lostMoneyFromOperations, readMeasures, shareGrowth,
  ttmOf, verdictOf,
} from "./score";
import {
  at, averages, balance, company, fact, flow, plusDays, quarterOf, series, steady, tenQuarters, TEN_QUARTERS, TODAY,
  OPERATING, YOUNG, youngCompany,
} from "./health-test-utils";
import type { CompanyProfile, Period, Row } from "./health-test-utils";

async function buildingBlocks() {
  console.log("health check: building blocks");

  await test("one figure per period: a restated figure from the latest filing replaces the original (correction 5)", () => {
    const original = fact("2024-01-01", "2024-12-31", -100, { filed: "2025-03-01", form: "10-K" });
    const restated = fact("2024-01-01", "2024-12-31", -130, { filed: "2026-03-01", form: "10-K" });
    for (const order of [[original, restated], [restated, original]]) {
      const kept = dedupeDurations(openFacts(company({ X: order })).get("X"));
      assert.equal(kept.length, 1);
      assert.equal(kept[0].val, -130);
    }
    // The fourth quarter is the year minus its first nine months, so it must move with the restated year.
    const nineMonths = fact("2024-01-01", "2024-09-30", -60, { filed: "2024-11-01" });
    assert.equal(series([original, nineMonths, restated])["2024-12-31"], -70);
  });

  await test("one figure per period: an annual or quarterly report beats a later registration filing (correction 12)", () => {
    const report = fact("2025-01-01", "2025-03-31", 10, { filed: "2025-05-10", form: "10-Q" });
    const prospectus = fact("2025-01-01", "2025-03-31", 99, { filed: "2025-09-01", form: "S-1" });
    assert.equal(dedupeDurations(openFacts(company({ X: [report, prospectus] })).get("X"))[0].val, 10);
    assert.equal(dedupeDurations(openFacts(company({ X: [prospectus, report] })).get("X"))[0].val, 10);
    const amended = fact("2025-01-01", "2025-03-31", 12, { filed: "2025-06-20", form: "10-Q/A" });
    assert.equal(dedupeDurations(openFacts(company({ X: [report, amended, prospectus] })).get("X"))[0].val, 12, "between two reports the later one wins");
    assert.equal(dedupeDurations(openFacts(company({ X: [prospectus] })).get("X"))[0].val, 99, "a registration filing is used when it is all there is");
    const balances = [balance("2025-12-31", 500, { filed: "2026-03-01", form: "10-K" }), balance("2025-12-31", 900, { filed: "2026-06-01", form: "424B4" })];
    assert.equal(dedupeInstants(openFacts(company({ Assets: balances })).get("Assets"))[0].val, 500);
    assert.equal(instantAt(openFacts(company({ Assets: balances })).get("Assets"), "2025-12-31")?.value, 500);
  });

  await test("quarterly figures: reported quarters, year-to-date differences, and the year minus three quarters", () => {
    const yearToDate = [
      fact("2025-01-01", "2025-03-31", 10),
      fact("2025-01-01", "2025-06-30", 25),
      fact("2025-01-01", "2025-09-30", 45),
      fact("2025-01-01", "2025-12-31", 70, { form: "10-K" }),
    ];
    assert.deepEqual(series(yearToDate), { "2025-03-31": 10, "2025-06-30": 15, "2025-09-30": 20, "2025-12-31": 25 });
    const points = quarterlySeries(openFacts(company({ X: yearToDate })).get("X")).points;
    assert.deepEqual(points.map((p) => p.derived), [false, true, true, true]);
    assert.equal(points[3].filed, plusDays("2025-12-31", 40));

    const threeQuarters = [
      fact("2024-01-01", "2024-03-31", 1),
      fact("2024-04-01", "2024-06-30", 2),
      fact("2024-07-01", "2024-09-30", 3),
      fact("2024-01-01", "2024-12-31", 10, { form: "10-K" }),
    ];
    assert.equal(series(threeQuarters)["2024-12-31"], 4);
    assert.equal(series(threeQuarters.slice(1))["2024-12-31"], undefined, "with only two quarters known the fourth cannot be worked out");
    assert.deepEqual(series([fact("2025-01-01", "2025-12-31", 70), fact("2025-02-01", "2025-02-28", 5)]), {}, "a year or a month alone is not a quarter");
  });

  await test("fourth quarter that does not add up to the year is left out, not guessed (correction 3)", () => {
    // Edible Garden's pattern: three reported quarters, a mis-tagged nine-month figure, the full year.
    const misTagged = [
      fact("2025-01-01", "2025-03-31", -3_324_000),
      fact("2025-04-01", "2025-06-30", -4_043_000),
      fact("2025-07-01", "2025-09-30", -4_045_000),
      fact("2025-01-01", "2025-09-30", -21_245_000),
      fact("2025-01-01", "2025-12-31", -17_332_000, { form: "10-K" }),
    ];
    const s = series(misTagged);
    assert.equal(s["2025-12-31"], undefined, "year minus nine months would give a profit of 3,913,000 in a year of losses");
    assert.deepEqual([s["2025-03-31"], s["2025-06-30"], s["2025-09-30"]], [-3_324_000, -4_043_000, -4_045_000]);

    // The same year with a correct nine-month figure adds up, so the fourth quarter is used.
    const correct = misTagged.map((f) => (f.end === "2025-09-30" && f.start === "2025-01-01" ? { ...f, val: -11_412_000 } : f));
    assert.equal(series(correct)["2025-12-31"], -5_920_000);
  });

  await test("fourth quarter check: within 1% of the year (or 1,000) is close enough", () => {
    const year = (nineMonths: number, fullYear: number, each: number) => [
      fact("2025-01-01", "2025-03-31", each),
      fact("2025-04-01", "2025-06-30", each),
      fact("2025-07-01", "2025-09-30", each),
      fact("2025-01-01", "2025-09-30", nineMonths),
      fact("2025-01-01", "2025-12-31", fullYear, { form: "10-K" }),
    ];
    assert.equal(yearTolerance(400_000), 4000);
    assert.equal(yearTolerance(-5000), 1000);
    assert.equal(series(year(304_000, 400_000, 100_000))["2025-12-31"], 96_000, "exactly 1% out: kept");
    assert.equal(series(year(304_001, 400_000, 100_000))["2025-12-31"], undefined, "just over 1% out: left out");
    assert.equal(series(year(4_000, 5_000, 1_000))["2025-12-31"], 1_000, "exactly 1,000 out on a small year: kept");
    assert.equal(series(year(4_001, 5_000, 1_000))["2025-12-31"], undefined);
  });

  await test("a stand-alone fourth-quarter fact that contradicts both subtractions is replaced by them (correction 3, T Stamp's pattern)", () => {
    const quarters = [
      fact("2025-01-01", "2025-03-31", -2_157_387),
      fact("2025-04-01", "2025-06-30", -1_711_958),
      fact("2025-07-01", "2025-09-30", -1_911_952),
      fact("2025-01-01", "2025-09-30", -5_781_297),
      fact("2025-01-01", "2025-12-31", -8_325_099, { form: "10-K" }),
    ];
    const fullYearTaggedAsQuarter = fact("2025-10-01", "2025-12-31", -8_330_000, { form: "10-K" });
    const points = quarterlySeries(openFacts(company({ X: [...quarters, fullYearTaggedAsQuarter] })).get("X")).points;
    assert.equal(points[3].value, -2_543_802);
    assert.equal(points[3].derived, true);
    // A stand-alone fact that agrees with the year is simply used.
    assert.equal(series([...quarters, fact("2025-10-01", "2025-12-31", -2_543_802, { form: "10-K" })])["2025-12-31"], -2_543_802);
    // With no nine-month figure there is nothing to settle the disagreement, so the reported fact stays.
    assert.equal(series([...quarters.filter((f) => f.end !== "2025-09-30" || f.start !== "2025-01-01"), fullYearTaggedAsQuarter])["2025-12-31"], -8_330_000);
  });

  await test("the same quarter a year ago, and quarters in a row", () => {
    const s = quarterlySeries(openFacts(company({ X: flow(tenQuarters(1, 2)) })).get("X"));
    assert.equal(yearAgo(s, "2026-06-30")?.end, "2025-06-30");
    assert.equal(yearAgo(s, "2024-06-30"), null);
    assert.equal(areConsecutive(["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30"]), true);
    assert.equal(areConsecutive(["2025-06-30", "2025-09-30", "2026-03-31", "2026-06-30"]), false);
    assert.equal(areConsecutive(["2025-09-27", "2025-12-27", "2026-03-28", "2026-06-27"]), true, "52-week calendars");
  });

  await test("last twelve months: a full year, or last year + this year so far - the same stretch last year, or four quarters", () => {
    const rows = flow({ "2025Q1": 10, "2025Q2": 15, "2025Q3": 20, "2025Q4": 25, "2026Q1": 30, "2026Q2": 10 });
    const facts = openFacts(company({ X: rows })).get("X");
    assert.equal(trailingTwelveMonths(facts, "2025-12-31")?.value, 70);
    assert.equal(trailingTwelveMonths(facts, "2026-06-30")?.value, 70 + 40 - 25);
    assert.equal(trailingTwelveMonths(facts, "2026-06-30")?.filed, plusDays("2026-06-30", 40));
    const quartersOnly = (["2025Q3", "2026Q1", "2026Q2"] as Period[]).map((p) => fact(quarterOf(p).start, quarterOf(p).end, 7));
    const q4 = fact("2025-10-01", "2025-12-31", 9);
    assert.equal(trailingTwelveMonths(openFacts(company({ X: [...quartersOnly, q4] })).get("X"), "2026-06-30")?.value, 30);
    assert.equal(trailingTwelveMonths(openFacts(company({ X: quartersOnly })).get("X"), "2026-06-30"), null, "three quarters are not twelve months");
    assert.equal(trailingTwelveMonths([], "2026-06-30"), null);
  });

  await test("one tag per measure: the twelve-month total comes from the tag chosen for the quarters (correction 11)", () => {
    const source = openFacts(company({ NetIncomeLoss: flow(tenQuarters(-1, -10)), ProfitLoss: flow(tenQuarters(-1, -25)) }));
    assert.equal(ttmOf(source, NET_INCOME_TAGS, at, "ProfitLoss")?.value, -100);
    assert.equal(ttmOf(source, NET_INCOME_TAGS, at, "NetIncomeLoss")?.value, -40);
    const onlyFirst = openFacts(company({ NetIncomeLoss: flow(tenQuarters(-1, -10)) }));
    assert.equal(ttmOf(onlyFirst, NET_INCOME_TAGS, at, "ProfitLoss")?.value, -40, "another tag is used only when the chosen one has nothing");
    assert.equal(bestSeries(source, NET_INCOME_TAGS).tag, "NetIncomeLoss", "on a tie the tag listed first is read");
  });

  await test("sales reported as collaboration revenue are read (correction 10)", () => {
    const m = readMeasures(openFacts(company({ RevenueFromCollaborativeArrangementExcludingRevenueFromContractWithCustomer: flow(tenQuarters(5, 9)) })));
    assert.equal(m.revenue.tag, "RevenueFromCollaborativeArrangementExcludingRevenueFromContractWithCustomer");
    assert.equal(m.revenue.series.at.get(at)?.value, 9);
  });

  await test("cash and investments are built from balance-sheet lines, nothing counted twice (correction 2)", () => {
    const funds = (lines: Record<string, number>) => liquidFunds(openFacts(company(Object.fromEntries(Object.entries(lines).map(([tag, v]) => [tag, [balance(at, v)]])))), at)?.value ?? null;
    const RESTRICTED = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
    const FOOTNOTE = "DebtSecuritiesAvailableForSaleExcludingAccruedInterest";

    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, [RESTRICTED]: 150 }), 100, "cash set aside does not count when free cash is reported");
    assert.equal(funds({ Cash: 80, [RESTRICTED]: 150 }), 80);
    assert.equal(funds({ [RESTRICTED]: 150 }), 150, "used only when it is the only cash figure");
    assert.equal(funds({ Assets: 900 }), null, "no cash figure: unknown");
    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, MarketableSecuritiesCurrent: 50, MarketableSecuritiesNoncurrent: 30 }), 180);
    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, [FOOTNOTE]: 70 }), 170, "a footnote total is used when there is no balance-sheet line");
    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, MarketableSecuritiesCurrent: 50, [FOOTNOTE]: 70 }), 150, "and ignored when there is one");

    // Absci, 30 June 2026: the footnote total (191,676) includes cash equivalents already in cash. The first
    // proposal added it to cash and reported 300,595 - more than everything the company owned (268,917).
    const june = { CashAndCashEquivalentsAtCarryingValue: 107_865, [RESTRICTED]: 108_919, MarketableSecuritiesCurrent: 93_277, MarketableSecuritiesNoncurrent: 0, [FOOTNOTE]: 191_676, AssetsCurrent: 208_266, Assets: 268_917 };
    assert.equal(funds(june), 201_142);
    // Absci, 30 September 2025: the "noncurrent" 32,600 is part of the 142,999 on the balance sheet (all its
    // securities together are 143,191), so the two lines may not be added.
    const september = { CashAndCashEquivalentsAtCarryingValue: 9_476, [RESTRICTED]: 26_871, MarketableSecuritiesCurrent: 142_999, MarketableSecuritiesNoncurrent: 32_600, [FOOTNOTE]: 143_191, AssetsCurrent: 174_994 };
    assert.equal(funds(september), 9_476 + 143_191);
    // A "total" smaller than one of the lines is not a total of them (BioAge tags its long-term line this way).
    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 74, MarketableSecuritiesCurrent: 245, MarketableSecuritiesNoncurrent: 62, MarketableSecurities: 62 }), 381);

    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, [FOOTNOTE]: 500, AssetsCurrent: 300, LongTermInvestments: 50 }), 350, "never more than current assets plus long-term investments");
    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, MarketableSecuritiesCurrent: 50, CashCashEquivalentsAndShortTermInvestments: 170 }), 170, "a combined cash-and-investments figure is a floor");
    assert.equal(funds({ CashAndCashEquivalentsAtCarryingValue: 100, MarketableSecuritiesCurrent: 50, CashCashEquivalentsAndShortTermInvestments: 120 }), 150);
    const nearDate = openFacts(company({ Cash: [balance("2026-06-27", 42)] }));
    assert.equal(liquidFunds(nearDate, at)?.value, 42, "a balance within 6 days of the quarter end is that quarter's");
    assert.equal(liquidFunds(openFacts(company({ Cash: [balance("2026-06-20", 42)] })), at), null);
  });

  await test("share count: compared with a year ago inside the same report", () => {
    const TAG = "WeightedAverageNumberOfSharesOutstandingBasic";
    const source = openFacts(company({}, { [TAG]: averages(1000, 1200) }));
    assert.ok(Math.abs((shareGrowth(source, at, "2020-05-01")?.value ?? NaN) - 0.2) < 1e-12);
    assert.equal(shareGrowth(source, at, "2025-08-01"), null, "not yet filing reports for the whole year-ago quarter: no answer");
    assert.equal(shareGrowth(source, at, null), null);
    assert.equal(shareGrowth(source, "2026-09-30", "2020-05-01"), null, "no figures for the quarter");
    // A split between two reports does not distort it: the newest report restates last year's count too.
    const split = [
      fact("2025-04-01", "2025-06-30", 1000, { accn: "OLD", filed: "2025-08-09" }),
      fact("2026-04-01", "2026-06-30", 110, { accn: "NEW", filed: "2026-08-09" }),
      fact("2025-04-01", "2025-06-30", 100, { accn: "NEW", filed: "2026-08-09" }),
    ];
    assert.ok(Math.abs((shareGrowth(openFacts(company({}, { [TAG]: split })), at, "2020-05-01")?.value ?? NaN) - 0.1) < 1e-12);
  });

  await test("share count: the diluted figure is read when it is the only one (correction 7)", () => {
    const source = openFacts(company({}, { WeightedAverageNumberOfDilutedSharesOutstanding: averages(100, 3800) }));
    assert.equal(shareGrowth(source, at, "2020-05-01")?.value, 37);
    const both = openFacts(company({}, {
      WeightedAverageNumberOfDilutedSharesOutstanding: averages(100, 3800),
      WeightedAverageNumberOfSharesOutstandingBasic: averages(100, 110),
    }));
    assert.ok(Math.abs((shareGrowth(both, at, "2020-05-01")?.value ?? NaN) - 0.1) < 1e-12, "the basic count comes first");
  });

  await test("share count: a first annual report on a foreign-issuer form counts as reporting (correction 8)", () => {
    const TAG = "WeightedAverageNumberOfSharesOutstandingBasic";
    const shares = averages(1000, 1500);
    const usReportsOnly = openFacts(company({ Assets: [balance("2025-06-30", 1, { filed: "2025-08-09", form: "10-Q" })] }, { [TAG]: shares.filter((r) => r.filed >= "2025-08-09") }));
    assert.equal(firstReportFiled(usReportsOnly), "2025-08-09");
    assert.equal(shareGrowth(usReportsOnly, at, firstReportFiled(usReportsOnly)), null);
    const filedAbroadFirst = openFacts(company(
      { Assets: [balance("2023-12-31", 1, { filed: "2024-03-14", form: "40-F" }), balance("2025-06-30", 1, { filed: "2025-08-09", form: "10-Q" })] },
      { [TAG]: shares.filter((r) => r.filed >= "2025-08-09") },
    ));
    assert.equal(firstReportFiled(filedAbroadFirst), "2024-03-14");
    assert.equal(shareGrowth(filedAbroadFirst, at, firstReportFiled(filedAbroadFirst))?.value, 0.5);
    const prospectusOnly = openFacts(company({ Assets: [balance("2023-12-31", 1, { filed: "2024-03-14", form: "S-1" })] }));
    assert.equal(firstReportFiled(prospectusOnly), null, "a registration filing is not a report");
  });

  await test("share count: the fourth quarter's average is worked out from the year and the other three quarters (correction 9)", () => {
    const TAG = "WeightedAverageNumberOfSharesOutstandingBasic";
    const tenQ = (p: Period, now: number, before: number) => {
      const { year, start, end } = quarterOf(p);
      const o = { accn: `A-${p}`, filed: plusDays(end, 40) };
      return [fact(start, end, now, o), fact(`${year - 1}${start.slice(4)}`, `${year - 1}${end.slice(4)}`, before, o)];
    };
    const annual = (now: number, before: number) => [
      fact("2025-01-01", "2025-12-31", now, { accn: "K-2025", form: "10-K", filed: "2026-03-01" }),
      fact("2024-01-01", "2024-12-31", before, { accn: "K-2025", form: "10-K", filed: "2026-03-01" }),
    ];
    const quarters = [...tenQ("2025Q1", 100, 99), ...tenQ("2025Q2", 105, 100), ...tenQ("2025Q3", 115, 100)];
    // Year averages 115 and 100: up 15%. But the fourth quarters are 4x115-320 = 140 and 4x100-299 = 101: up 39%.
    const source = openFacts(company({}, { [TAG]: [...quarters, ...annual(115, 100)] }));
    const growth = shareGrowth(source, "2025-12-31", "2020-05-01")?.value ?? NaN;
    assert.ok(Math.abs(growth - (140 / 101 - 1)) < 1e-12, `expected about 0.386, got ${growth}`);
    // After a reverse split the annual report counts shares differently from the earlier quarterly reports, the
    // subtraction goes negative, and the year-on-year averages (both from the annual report) are used instead.
    const afterSplit = openFacts(company({}, { [TAG]: [...quarters, ...annual(10, 8)] }));
    assert.equal(shareGrowth(afterSplit, "2025-12-31", "2020-05-01")?.value, 0.25);
    // With a quarter missing, the same fallback.
    const twoQuarters = openFacts(company({}, { [TAG]: [...quarters.slice(0, 4), ...annual(115, 100)] }));
    assert.ok(Math.abs((shareGrowth(twoQuarters, "2025-12-31", "2020-05-01")?.value ?? NaN) - 0.15) < 1e-12);
  });

  await test("share count: figures from an annual or quarterly report are preferred to a registration filing's (correction 12)", () => {
    const TAG = "WeightedAverageNumberOfSharesOutstandingBasic";
    const rows = [
      fact("2026-04-01", "2026-06-30", 900, { accn: "S1", form: "S-1", filed: "2026-07-15" }),
      fact("2025-04-01", "2025-06-30", 100, { accn: "S1", form: "S-1", filed: "2026-07-15" }),
      fact("2026-04-01", "2026-06-30", 120, { accn: "Q", form: "10-Q", filed: "2026-08-09" }),
      fact("2025-04-01", "2025-06-30", 100, { accn: "Q", form: "10-Q", filed: "2026-08-09" }),
    ];
    assert.ok(Math.abs((shareGrowth(openFacts(company({}, { [TAG]: rows })), at, "2020-05-01")?.value ?? NaN) - 0.2) < 1e-12);
  });

  await test("verdict cut-offs: 75% Strong, 50% Mixed, under 50% Weak, fewer than 8 answers no score", () => {
    const answers = (pass: number, fail: number, none = 0) => [...Array(pass).fill(true), ...Array(fail).fill(false), ...Array(none).fill(null)];
    assert.deepEqual(verdictOf(answers(12, 4)), { verdict: "Strong", passed: 12, answered: 16 });
    assert.equal(verdictOf(answers(6, 2)).verdict, "Strong", "exactly 75%");
    assert.equal(verdictOf(answers(11, 4)).verdict, "Mixed", "73%");
    assert.equal(verdictOf(answers(8, 8)).verdict, "Mixed", "exactly 50%");
    assert.equal(verdictOf(answers(4, 4)).verdict, "Mixed");
    assert.equal(verdictOf(answers(7, 8)).verdict, "Weak", "47%");
    assert.equal(verdictOf(answers(0, 8)).verdict, "Weak");
    assert.deepEqual(verdictOf(answers(7, 0, 9)), { verdict: null, passed: 7, answered: 7 });
    assert.equal(verdictOf(answers(10, 0)).verdict, "Strong", "8 or more answers is enough: there is no higher minimum");
    assert.equal(verdictOf([]).verdict, null);
  });

  await test("lost money from operations: a missing twelve-month figure is unknown, never 'profitable' (correction 4)", () => {
    const ask = (ttmOperatingIncome: number | null, ttmNetIncome: number | null, operating: (number | null)[], net: (number | null)[]) =>
      lostMoneyFromOperations({ ttmOperatingIncome, ttmNetIncome, operatingIncomeQuarters: operating, netIncomeQuarters: net });
    const none = [null, null, null, null];
    assert.equal(ask(-5, 9, none, none), true, "the operating result comes first");
    assert.equal(ask(5, -9, none, none), false);
    assert.equal(ask(null, -9, none, none), true, "then the net result");
    assert.equal(ask(0, null, none, none), false);
    assert.equal(ask(null, null, [null, null, -3, -4], [1, 1, 1, 1]), true, "no twelve-month figure: the quarters that are known, operating first");
    assert.equal(ask(null, null, [null, null, null, -4], [null, null, 2, 3]), false, "one quarter is not enough; two net quarters are");
    assert.equal(ask(null, null, [null, null, null, -4], [null, null, null, -3]), null, "still unknown");
    assert.equal(ask(null, null, none, none), null);
  });

  await test("funds: by industry code or a net asset value per share in the last two years; code 6199 alone is not a fund (correction 6)", () => {
    const empty = openFacts({});
    for (const sic of ["6221", "6189", "6722", "6726"]) assert.equal(isFund(empty, { sic, isEmergingGrowth: true }, TODAY), true, sic);
    assert.equal(isFund(empty, { sic: "6199", isEmergingGrowth: true }, TODAY), false);
    assert.equal(isFund(empty, { sic: null, isEmergingGrowth: null }, TODAY), false);
    const nav = (end: string) => openFacts(company({}, {}, { NetAssetValuePerShare: { "USD/shares": [balance(end, 25.1)] } }));
    assert.equal(isFund(nav("2026-06-30"), { sic: null, isEmergingGrowth: true }, TODAY), true);
    assert.equal(isFund(nav("2023-06-30"), { sic: "6199", isEmergingGrowth: true }, TODAY), false, "a net asset value from three years ago does not count");
  });

  await test("blank-check companies: by the trust account, or by the industry code when there are no sales (correction 13)", () => {
    const blank: CompanyProfile = { sic: "6770", isEmergingGrowth: true };
    const empty = openFacts({});
    assert.equal(isBlankCheck(empty, blank, at, false), true);
    assert.equal(isBlankCheck(empty, blank, at, true), false, "the code stays on a company after it merges with a real business");
    assert.equal(isBlankCheck(empty, blank, null, false), true);
    const trust = (held: number, assets: number, end = at) => openFacts(company({ AssetsHeldInTrustNoncurrent: [balance(end, held)], Assets: [balance(at, assets)] }));
    assert.equal(isBlankCheck(trust(60, 100), OPERATING, at, true), true, "more than half of assets held in trust, whatever the code says");
    assert.equal(isBlankCheck(trust(50, 100), OPERATING, at, true), false, "exactly half is not more than half");
    assert.equal(isBlankCheck(trust(60, 100, "2026-05-31"), OPERATING, at, true), true, "a balance within 40 days counts");
    assert.equal(isBlankCheck(empty, OPERATING, at, false), false);
  });
}

async function main() {
  console.log("health fact tests");
  await buildingBlocks();
  if (!finish("health fact tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("health fact tests could not run:", error instanceof Error ? error.message : error);
  process.exit(1);
});
