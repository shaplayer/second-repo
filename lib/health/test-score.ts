/** Scoring and SEC fixture tests for lib/health/score.ts. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finish, test } from "../../scripts/testing";
import { dedupeDurations, liquidFunds, openFacts } from "./facts";
import { CHECK_TEXT, NO_SCORE, NOT_ADVICE, NOTE_BOTTOM_LINE, NOTE_NO_SALES, RULE_SET_CHECKS, scoreCompany } from "./index";
import { firstReportFiled, shareGrowth } from "./score";
import {
  FIXTURE_DIR, FIXTURE_TODAY, company, fact, fixture, fixtureList, flow, plusDays, quarterOf, row, scoreFixture,
  summary, steady, tenQuarters, TEN_QUARTERS, TODAY, OPERATING, YOUNG, youngCompany,
} from "./health-test-utils";
import type { CheckKey, CompanyProfile, Fundamentals, Period, Row } from "./health-test-utils";

async function scoring() {
  console.log("health check: scoring a company");

  await test("standard rules: Strong at exactly 75%, Mixed at exactly 50%, Weak just under", () => {
    // Sales doubled and profit rose from 20 to 30 every quarter, but the margin fell from 20% to 15%: 12 of 16.
    const strong = scoreCompany(steady(30), OPERATING, { today: TODAY, growthRules: false });
    assert.equal(summary(strong), "standard Strong 12/16");
    assert.deepEqual([row(strong, "salesGrew"), row(strong, "madeProfit"), row(strong, "profitGrew"), row(strong, "marginHeld")], ["TTTT", "TTTT", "TTTT", "FFFF"]);
    assert.equal(strong.health.noScoreReason, null);
    assert.deepEqual(strong.health.quarters.map((q) => q.end), ["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30"]);
    assert.equal(strong.health.quarters[3].filed, plusDays("2026-06-30", 40));
    assert.deepEqual(strong.health.checks.map((c) => [c.key, c.label, c.hint, c.counted]), RULE_SET_CHECKS.standard.map((k) => [k, CHECK_TEXT[k].label, CHECK_TEXT[k].hint, true]));

    // One quarter (the newest) where profit did not grow: 11 of 16 = 69%.
    assert.equal(summary(scoreCompany(steady([30, 30, 30, 20]), OPERATING, { today: TODAY, growthRules: false })), "standard Mixed 11/16");
    // Profit positive but lower than a year ago in every quarter: 8 of 16.
    const mixed = scoreCompany(steady(15), OPERATING, { today: TODAY, growthRules: false });
    assert.equal(summary(mixed), "standard Mixed 8/16");
    // ... and a loss in the newest quarter: 7 of 16.
    const weak = scoreCompany(steady([15, 15, 15, -1]), OPERATING, { today: TODAY, growthRules: false });
    assert.equal(summary(weak), "standard Weak 7/16");
    assert.equal(row(weak, "madeProfit"), "TTTF");

    // "Profit" is profit from operations (owner, Nov 13, 2026). A company whose bottom line is positive only
    // because of accounting gains, while its business loses money, has not made a profit.
    const paperGains = company({
      Revenues: flow(tenQuarters(100, 200)),
      NetIncomeLoss: flow(tenQuarters(20, 30)),
      OperatingIncomeLoss: flow(tenQuarters(-10, -40)),
    });
    const fooled = scoreCompany(paperGains, OPERATING, { today: TODAY, growthRules: false });
    assert.deepEqual([row(fooled, "salesGrew"), row(fooled, "madeProfit"), row(fooled, "profitGrew"), row(fooled, "marginHeld")], ["TTTT", "FFFF", "FFFF", "FFFF"]);
    assert.equal(summary(fooled), "standard Weak 4/16");
    assert.deepEqual(fooled.health.notes, []);
    // ... and the other way round: a one-off charge below the line does not hide a business that earns money.
    const oneOffCharge = company({
      Revenues: flow(tenQuarters(100, 200)),
      NetIncomeLoss: flow(tenQuarters(20, -5)),
      OperatingIncomeLoss: flow(tenQuarters(20, 45)),
    });
    assert.equal(row(scoreCompany(oneOffCharge, OPERATING, { today: TODAY, growthRules: false }), "madeProfit"), "TTTT");
    // A company that reports no profit-from-operations line (a bank): the bottom line is used, and the page says so.
    assert.deepEqual(strong.health.notes, [NOTE_BOTTOM_LINE]);
  });

  await test("the other numbers on the page: quarters, twelve-month totals, cash, newest filing used", () => {
    const f = scoreCompany(youngCompany({ cashPerQuarter: -30 }), OPERATING, { today: TODAY, growthRules: false });
    assert.equal(f.asOf, TODAY);
    assert.equal(f.quarters.length, 8);
    assert.deepEqual(f.quarters[0], { end: "2024-09-30", revenue: 100, netIncome: -50, operatingIncome: -55 });
    assert.deepEqual(f.quarters[7], { end: "2026-06-30", revenue: 150, netIncome: -40, operatingIncome: -45 });
    assert.deepEqual(f.ttm, { revenue: 600, netIncome: -160, operatingIncome: -180, operatingCashFlow: -120 });
    assert.deepEqual(f.cash, { liquid: 200, asOf: "2026-06-30", quarterlySpend: 30, months: 20 });
    assert.equal(f.sourceFiled, plusDays("2026-06-30", 40));
    const earning = scoreCompany(youngCompany({ cashPerQuarter: 5 }), OPERATING, { today: TODAY, growthRules: false });
    assert.deepEqual(earning.cash, { liquid: 200, asOf: "2026-06-30", quarterlySpend: null, months: "cash-flow positive" });
  });

  await test("no score: fewer than 8 answers", () => {
    // Four quarters and nothing to compare them with: only "made a profit" can be answered.
    const short = company({ NetIncomeLoss: (["2025Q3", "2026Q1", "2026Q2"] as Period[]).map((p) => fact(quarterOf(p).start, quarterOf(p).end, 5)).concat(fact("2025-10-01", "2025-12-31", 5)) });
    const f = scoreCompany(short, OPERATING, { today: TODAY, growthRules: false });
    assert.equal(f.health.verdict, null);
    assert.equal(f.health.noScoreReason, NO_SCORE.notEnoughReports);
    assert.equal(f.health.noScoreReason, "Not enough quarterly reports yet (needs 4). Shows up after the company's next quarterly report.");
    assert.equal(f.health.answered, 4);
    assert.equal(f.health.quarters.length, 4);
    assert.equal(row(f, "madeProfit"), "TTTT");
  });

  await test("no score: the four quarters must be in a row (correction 1)", () => {
    const withGap = (rows: Row[]) => rows.filter((r) => r.end !== "2025-12-31");
    const facts = company({ Revenues: withGap(flow(tenQuarters(100, 200))), NetIncomeLoss: withGap(flow(tenQuarters(20, 30))) });
    const f = scoreCompany(facts, OPERATING, { today: TODAY, growthRules: false });
    assert.equal(f.health.verdict, null, "the newest four are Jun 2025, Sep 2025, Mar 2026, Jun 2026: one is missing in between");
    assert.equal(f.health.noScoreReason, NO_SCORE.notEnoughReports);
    assert.deepEqual(f.health.checks, []);
    assert.equal(f.quarters.length, 8, "the numbers that exist are still shown");
    const three = company({ NetIncomeLoss: flow({ "2025Q4": 1, "2026Q1": 1, "2026Q2": 1 }) });
    assert.equal(scoreCompany(three, OPERATING, { today: TODAY, growthRules: false }).health.noScoreReason, NO_SCORE.notEnoughReports);
  });

  await test("no score: newest quarter more than 230 days old", () => {
    const facts = steady(30);
    assert.equal(scoreCompany(facts, OPERATING, { today: plusDays("2026-06-30", 230), growthRules: false }).health.verdict, "Strong");
    const stale = scoreCompany(facts, OPERATING, { today: plusDays("2026-06-30", 231), growthRules: false });
    assert.equal(stale.health.verdict, null);
    assert.equal(stale.health.noScoreReason, "The company's latest quarterly report is too old to score.");
  });

  await test("no score: blank-check companies and funds, whatever the flag", () => {
    for (const growthRules of [true, false]) {
      const spac = scoreCompany(youngCompany({ sales: false }), { sic: "6770", isEmergingGrowth: true }, { today: TODAY, growthRules });
      assert.equal(spac.health.verdict, null);
      assert.equal(spac.health.noScoreReason, "Blank-check companies (SPACs) get no health check.");
      assert.equal(spac.health.ruleSet, "standard");
      const fund = scoreCompany(steady(30), { sic: "6726", isEmergingGrowth: true }, { today: TODAY, growthRules });
      assert.equal(fund.health.noScoreReason, "Funds get no health check.");
      // Code 6770 but with sales (it merged with a business) and code 6199 are scored like any company.
      assert.equal(scoreCompany(steady(30), { sic: "6770", isEmergingGrowth: false }, { today: TODAY, growthRules }).health.verdict, "Strong");
      assert.equal(scoreCompany(steady(30), { sic: "6199", isEmergingGrowth: false }, { today: TODAY, growthRules }).health.verdict, "Strong");
    }
  });

  await test("odd or missing data never throws: no score, with a reason", () => {
    const ifrsOnly = { facts: { "ifrs-full": { ProfitLoss: { units: { USD: flow(tenQuarters(1, 2)) } } }, dei: {} } };
    const emptyArrays = { facts: { "us-gaap": { NetIncomeLoss: { units: { USD: [] } }, Revenues: { units: { USD: [] } }, Assets: { units: {} } } } };
    const rubbish = { facts: { "us-gaap": { NetIncomeLoss: { units: { USD: [null, 7, "x", {}, { end: "not a date", val: 1, filed: "2026-01-01" }, { start: "2026-04-01", end: "2026-06-30", val: "12", filed: "2026-08-01" }, { start: "2026-07-01", end: "2026-06-30", val: 1, filed: "2026-08-01" }] } }, Revenues: 5, Assets: { units: [1, 2] } } } };
    const cases: [string, unknown][] = [
      ["{}", {}], ["null", null], ["undefined", undefined], ["a string", "facts"], ["a number", 42], ["an array", []],
      ["facts: null", { facts: null }], ["only international-rules figures", ifrsOnly], ["every list empty", emptyArrays], ["rubbish inside", rubbish],
      ["figures in another currency", { facts: { "us-gaap": { NetIncomeLoss: { units: { CAD: flow(tenQuarters(1, 2)) } } } } }],
    ];
    for (const [name, facts] of cases) {
      for (const growthRules of [true, false]) {
        const f = scoreCompany(facts, YOUNG, { today: TODAY, growthRules });
        assert.equal(f.health.verdict, null, name);
        assert.equal(f.health.noScoreReason, "This company's SEC filings don't include the numbers the health check needs.", name);
        assert.deepEqual([f.health.passed, f.health.answered, f.health.quarters, f.health.checks, f.quarters, f.sourceFiled], [0, 0, [], [], [], null], name);
        assert.deepEqual(f.ttm, { revenue: null, netIncome: null, operatingIncome: null, operatingCashFlow: null }, name);
      }
    }
    // A missing profile is treated as "nothing known", and a bad date for today is a programming error.
    assert.equal(scoreCompany(steady(30), { sic: null, isEmergingGrowth: null }, { today: TODAY, growthRules: true }).health.verdict, "Strong");
    assert.equal(scoreCompany(steady(30), undefined as unknown as CompanyProfile, { today: TODAY, growthRules: true }).health.verdict, "Strong");
    assert.throws(() => scoreCompany({}, OPERATING, { today: "yesterday", growthRules: false }), /ISO date/);
  });

  await test("growth rules: only with the flag on, for an emerging growth company that lost money from operations", () => {
    const facts = youngCompany();
    const on = { today: TODAY, growthRules: true };
    const growth = scoreCompany(facts, YOUNG, on);
    assert.equal(growth.health.ruleSet, "growth");
    assert.deepEqual(growth.health.checks.map((c) => c.key), ["salesGrew", "closerToProfit", "yearCash", "twoYearsCash", "fewNewShares"]);
    // Sales 100 -> 150, operating loss 55 -> 45 of sales, cash 500/400/300/200 against 120 a year, shares up 10%.
    assert.deepEqual(["salesGrew", "closerToProfit", "yearCash", "twoYearsCash", "fewNewShares"].map((k) => row(growth, k as CheckKey)), ["TTTT", "TTTT", "TTTT", "TTTF", "TTTT"]);
    assert.equal(summary(growth), "growth Strong 19/20");
    assert.deepEqual(growth.health.notes, []);

    assert.equal(scoreCompany(facts, { ...YOUNG, isEmergingGrowth: false }, on).health.ruleSet, "standard");
    assert.equal(scoreCompany(facts, { ...YOUNG, isEmergingGrowth: null }, on).health.ruleSet, "standard", "not known to be an emerging growth company");
    assert.equal(scoreCompany(steady(30), YOUNG, on).health.ruleSet, "standard", "a profitable emerging growth company keeps the standard rules");
    // The same company on the standard rules: sales up, losses smaller, margin better, but never a profit.
    const off = scoreCompany(facts, YOUNG, { today: TODAY, growthRules: false });
    assert.equal(summary(off), "standard Strong 12/16");
    assert.equal(row(off, "madeProfit"), "FFFF");
    assert.equal(scoreCompany(facts, YOUNG, { today: TODAY, growthRules: "yes" as unknown as boolean }).health.ruleSet, "standard", "anything but true keeps the flag off");
  });

  await test("growth rules: with no sales yet the two sales checks do not count", () => {
    const f = scoreCompany(youngCompany({ sales: false }), YOUNG, { today: TODAY, growthRules: true });
    assert.equal(f.health.ruleSet, "growth");
    assert.deepEqual(f.health.notes, ["No sales yet, so the two sales checks don't count."]);
    assert.deepEqual(f.health.notes, [NOTE_NO_SALES]);
    assert.deepEqual(f.health.checks.map((c) => [c.key, c.counted]), [["salesGrew", false], ["closerToProfit", false], ["yearCash", true], ["twoYearsCash", true], ["fewNewShares", true]]);
    assert.deepEqual([row(f, "salesGrew"), row(f, "closerToProfit")], ["----", "----"]);
    assert.equal(summary(f), "growth Strong 11/12");
    // Sales under a tenth of costs count as no sales: 15 a quarter against costs of 60.
    const tiny = company({ Revenues: flow(tenQuarters(10, 15)), NetIncomeLoss: flow(tenQuarters(-150, -140)), OperatingIncomeLoss: flow(tenQuarters(-150, -145)) });
    assert.deepEqual(scoreCompany(tiny, YOUNG, { today: TODAY, growthRules: true }).health.notes, [NOTE_NO_SALES]);
  });

  await test("growth rules switched off: the growth checks are never even looked up", () => {
    const facts = youngCompany() as { facts: Record<string, Record<string, unknown>> };
    const run = (growthRules: boolean) => {
      const read = new Set<string>();
      const watched = { ...facts, facts: { "us-gaap": new Proxy(facts.facts["us-gaap"], { get: (target, key) => (typeof key === "string" && read.add(key), Reflect.get(target, key)) }) } };
      const f = scoreCompany(watched, YOUNG, { today: TODAY, growthRules });
      return { f, shareTagsRead: [...read].filter((tag) => tag.startsWith("WeightedAverageNumberOf")) };
    };
    const off = run(false);
    assert.equal(off.f.health.ruleSet, "standard");
    assert.deepEqual(off.shareTagsRead, [], "the share count is only used by the growth rules");
    assert.ok(run(true).shareTagsRead.length > 0, "the same company with the flag on does read it");
  });

  await test("plain English: no form codes and no trading words in anything a visitor can see", () => {
    const facts = youngCompany({ sales: false });
    const shown: string[] = [NOT_ADVICE, NOTE_NO_SALES, ...Object.values(NO_SCORE), ...Object.values(CHECK_TEXT).flatMap((t) => [t.label, t.hint])];
    for (const growthRules of [true, false]) {
      const h = scoreCompany(facts, YOUNG, { today: TODAY, growthRules }).health;
      shown.push(...h.notes, ...h.checks.flatMap((c) => [c.label, c.hint]));
    }
    for (const text of shown) {
      assert.doesNotMatch(text, /\b(buy|sell|buying|selling)\b/i, text);
      assert.doesNotMatch(text, /\b(10-?[QK]|8-?K|20-?F|40-?F|S-?1|EGC|TTM|XBRL)\b/, text);
    }
    assert.match(NOT_ADVICE, /not investment advice/i);
    assert.equal(CHECK_TEXT.fewNewShares.hint, "Share count up 20% or less on a year ago");
    assert.equal(CHECK_TEXT.closerToProfit.label, "Got closer to profit");
  });
}

async function realCompanies() {
  console.log(`health check: real companies (as of ${FIXTURE_TODAY})`);
  const rows = (f: Fundamentals) => Object.fromEntries(f.health.checks.map((c) => [c.key, row(f, c.key)]));

  await test("fixtures: at most 10 companies, each file well under 200 KB, each with its profile", () => {
    const list = fixtureList();
    assert.ok(list.length >= 9 && list.length <= 10);
    for (const c of list) {
      assert.ok(readFileSync(`${FIXTURE_DIR}/${c.file}`).length < 100_000, c.file);
      assert.ok(c.name && typeof c.isEmergingGrowth === "boolean" && c.cik > 0, c.file);
    }
  });

  await test("Beta Bionics: growth rules, Strong", () => {
    const f = scoreFixture("beta-bionics", true);
    assert.equal(summary(f), "growth Strong 17/18");
    assert.deepEqual(rows(f), { salesGrew: "TTTT", closerToProfit: "TTTF", yearCash: "TTTT", twoYearsCash: "TTTT", fewNewShares: "--TT" });
    assert.deepEqual(f.health.quarters, [
      { end: "2025-12-31", filed: "2026-02-24" }, { end: "2026-03-31", filed: "2026-04-21" }, { end: "2026-06-30", filed: "2026-07-29" }, { end: "2026-09-30", filed: "2026-10-27" },
    ]);
    assert.deepEqual(f.ttm, { revenue: 127_265_000, netIncome: -83_117_000, operatingIncome: -92_582_000, operatingCashFlow: -59_368_000 });
    assert.equal(f.cash.liquid, 240_204_000);
    assert.equal(f.cash.quarterlySpend, 14_842_000);
    assert.equal(Math.round(Number(f.cash.months) * 10) / 10, 48.6);
    assert.equal(f.sourceFiled, "2026-10-27");
    assert.equal(summary(scoreFixture("beta-bionics", false)), "standard Weak 7/16");
  });

  await test("i-80 Gold: growth rules, Mixed; its first reports were on a foreign-issuer form (correction 8)", () => {
    const f = scoreFixture("i-80-gold", true);
    assert.equal(summary(f), "growth Mixed 10/20");
    assert.deepEqual(rows(f), { salesGrew: "FTFT", closerToProfit: "FTFF", yearCash: "FTTT", twoYearsCash: "FTTT", fewNewShares: "FFFT" });
    assert.equal(firstReportFiled(openFacts(fixture("i-80-gold").facts)), "2023-03-14");
    assert.equal(summary(scoreFixture("i-80-gold", false)), "standard Weak 3/16");
  });

  await test("T Stamp: growth rules, Weak; the mis-tagged fourth quarter is corrected (correction 3)", () => {
    const f = scoreFixture("t-stamp", true);
    assert.equal(summary(f), "growth Weak 6/20");
    assert.deepEqual(rows(f), { salesGrew: "TFTT", closerToProfit: "TFTF", yearCash: "FTFF", twoYearsCash: "FFFF", fewNewShares: "FFFF" });
    assert.equal(f.quarters.find((q) => q.end === "2025-12-31")?.netIncome, -2_543_802, "not the full-year loss of 8,330,000 the annual report tags as the quarter");
    const standard = scoreFixture("t-stamp", false);
    assert.equal(summary(standard), "standard Weak 6/16");
    assert.deepEqual(rows(standard), { salesGrew: "TFTT", madeProfit: "FFFF", profitGrew: "TFFF", marginHeld: "TFTF" });
  });

  await test("Absci: growth rules, Weak, no sales yet; cash is not counted twice (correction 2)", () => {
    const f = scoreFixture("absci", true);
    assert.equal(summary(f), "growth Weak 4/12");
    assert.deepEqual(f.health.notes, [NOTE_NO_SALES]);
    assert.deepEqual(rows(f), { salesGrew: "----", closerToProfit: "----", yearCash: "TTTT", twoYearsCash: "FFFF", fewNewShares: "FFFF" });
    assert.deepEqual(f.health.checks.filter((c) => !c.counted).map((c) => c.key), ["salesGrew", "closerToProfit"]);
    assert.equal(f.cash.liquid, 201_142_000, "the first proposal counted 300,595,000, more than the company's total assets of 268,917,000");
    assert.equal(Math.round(Number(f.cash.months) * 10) / 10, 22.3);
    const source = openFacts(fixture("absci").facts);
    assert.deepEqual(["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30"].map((end) => liquidFunds(source, end)?.value), [152_667_000, 156_092_000, 130_505_000, 201_142_000]);
    assert.equal(summary(scoreFixture("absci", false)), "standard Weak 0/16");
  });

  await test("Edible Garden: no score, because its fourth quarter of 2025 does not add up (corrections 1 and 3)", () => {
    for (const growthRules of [true, false]) {
      const f = scoreFixture("edible-garden", growthRules);
      assert.equal(f.health.verdict, null);
      assert.equal(f.health.noScoreReason, NO_SCORE.notEnoughReports);
      assert.deepEqual(f.quarters.slice(-4).map((q) => q.end), ["2025-06-30", "2025-09-30", "2026-03-31", "2026-06-30"]);
    }
    const source = openFacts(fixture("edible-garden").facts);
    assert.equal(source.series("NetIncomeLoss").at.get("2025-12-31"), undefined, "year minus the mis-tagged nine months would be a profit of 3,913,000");
    assert.equal(source.series("NetIncomeLoss").at.get("2025-09-30")?.value, -4_045_000);
    // Only the diluted share count is tagged; without it a roughly 38-fold increase went unnoticed (correction 7).
    const growth = shareGrowth(source, "2026-06-30", firstReportFiled(source))?.value ?? NaN;
    assert.ok(growth > 37 && growth < 38, `share count growth ${growth}`);
    assert.equal(liquidFunds(source, "2026-06-30")?.value, 658_000, "cash it is free to use, not the 10,658,000 that includes money set aside");
  });

  await test("ImageneBio: the restated 2024 loss is used (correction 5); growth rules Mixed, standard rules Weak", () => {
    const { facts } = fixture("imagenebio");
    const yearFacts = openFacts(facts).get("NetIncomeLoss").filter((f) => f.start === "2024-01-01" && f.end === "2024-12-31");
    assert.deepEqual([...new Set(yearFacts.map((f) => f.val))].sort((a, b) => a - b), [-49_234_000, -36_568_000], "filed twice with different figures");
    assert.equal(dedupeDurations(yearFacts)[0].val, -36_568_000);
    assert.equal(openFacts(facts).series("NetIncomeLoss").at.get("2024-12-31")?.value, -4_812_000, "the old site kept the first figure and got -17,478,000");
    const f = scoreFixture("imagenebio", true);
    assert.equal(summary(f), "growth Mixed 8/12");
    assert.deepEqual(rows(f), { salesGrew: "----", closerToProfit: "----", yearCash: "TTTT", twoYearsCash: "TTTT", fewNewShares: "FFFF" });
    const standard = scoreFixture("imagenebio", false);
    assert.equal(summary(standard), "standard Weak 1/8");
    assert.deepEqual(rows(standard), { salesGrew: "F---", madeProfit: "FFFF", profitGrew: "-FFT", marginHeld: "----" });
  });

  await test("Werewolf: its collaboration revenue counts as sales (correction 10)", () => {
    const f = scoreFixture("werewolf", true);
    assert.equal(summary(f), "growth Weak 7/16");
    assert.deepEqual(f.health.notes, []);
    assert.deepEqual(rows(f), { salesGrew: "FF-T", closerToProfit: "---T", yearCash: "TFFF", twoYearsCash: "FFFF", fewNewShares: "TTTT" });
    assert.equal(f.ttm.revenue, 21_000_000);
    const standard = scoreFixture("werewolf", false);
    assert.equal(summary(standard), "standard Mixed 6/11");
    assert.equal(rows(standard).salesGrew, "FF-T");
  });

  await test("Omada Health: a profitable emerging growth company stays on the standard rules", () => {
    for (const growthRules of [true, false]) {
      const f = scoreFixture("omada-health", growthRules);
      assert.equal(summary(f), "standard Strong 15/16");
      assert.deepEqual(rows(f), { salesGrew: "TTTT", madeProfit: "TFTT", profitGrew: "TTTT", marginHeld: "TTTT" });
      assert.equal(f.cash.months, "cash-flow positive");
      assert.equal(f.ttm.operatingIncome, 6_869_000);
    }
  });

  await test("Melar Acquisition: a blank-check company gets no score (found by its trust account, not its industry code)", () => {
    assert.equal(fixture("melar-acquisition").profile.sic, "7389");
    for (const growthRules of [true, false]) {
      const f = scoreFixture("melar-acquisition", growthRules);
      assert.equal(f.health.verdict, null);
      assert.equal(f.health.noScoreReason, NO_SCORE.blankCheck);
      assert.deepEqual(f.health.checks, []);
    }
  });

  await test("BlossomHill: a new listing with fewer than four quarterly reports gets no score yet", () => {
    for (const growthRules of [true, false]) {
      const f = scoreFixture("blossomhill", growthRules);
      assert.equal(f.health.verdict, null);
      assert.equal(f.health.noScoreReason, NO_SCORE.notEnoughReports);
      assert.equal(f.quarters.length, 2);
      assert.equal(f.ttm.netIncome, null);
      assert.equal(f.cash.liquid, 95_376_000);
    }
  });

  await test("growth rules switched off: every company gets the standard rules or no score, and no growth check appears", () => {
    const growthOnly: CheckKey[] = ["closerToProfit", "yearCash", "twoYearsCash", "fewNewShares"];
    let scored = 0;
    for (const c of fixtureList()) {
      const f = scoreFixture(c.file.replace(/\.json$/, ""), false);
      assert.equal(f.health.ruleSet, "standard", c.name);
      assert.deepEqual(f.health.notes, [], c.name);
      assert.deepEqual(f.health.checks.filter((k) => growthOnly.includes(k.key)), [], c.name);
      assert.ok((f.health.verdict === null) !== (f.health.noScoreReason === null), `${c.name}: a verdict or a reason, never both`);
      if (f.health.verdict) {
        scored++;
        assert.deepEqual(f.health.checks.map((k) => k.key), ["salesGrew", "madeProfit", "profitGrew", "marginHeld"], c.name);
      }
    }
    assert.equal(scored, 7);
  });
}

async function main() {
  console.log(`health score tests (fixtures as of ${FIXTURE_TODAY})`);
  await scoring();
  await realCompanies();
  if (!finish("health score tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("health score tests could not run:", error instanceof Error ? error.message : error);
  process.exit(1);
});
