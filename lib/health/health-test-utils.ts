import { readFileSync } from "node:fs";
import { openFacts, quarterlySeries } from "./facts";
import { scoreCompany } from "./score";
import type { CheckKey, CompanyProfile, Fundamentals } from "./types";
export type { CheckKey, CompanyProfile, Fundamentals } from "./types";

/* ------------------------------------------------------------ hand-made facts */

type Row = { start?: string; end: string; val: number; accn: string; form: string; filed: string };
type Period = `${number}Q${1 | 2 | 3 | 4}`;

const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const QUARTER_DATES = { 1: ["01-01", "03-31"], 2: ["04-01", "06-30"], 3: ["07-01", "09-30"], 4: ["10-01", "12-31"] } as const;
const quarterOf = (p: Period) => {
  const year = Number(p.slice(0, 4));
  const q = Number(p.slice(5)) as 1 | 2 | 3 | 4;
  return { year, q, start: `${year}-${QUARTER_DATES[q][0]}`, end: `${year}-${QUARTER_DATES[q][1]}` };
};

/** One fact. Filed 40 days after the period ends unless told otherwise. */
function fact(start: string | null, end: string, val: number, o: { filed?: string; form?: string; accn?: string } = {}): Row {
  const filed = o.filed ?? plusDays(end, 40);
  const row: Row = { end, val, accn: o.accn ?? `A-${filed}`, form: o.form ?? "10-Q", filed };
  return start ? { start, ...row } : row;
}

/**
 * What a company with a calendar year files for one measure: each of the first three quarters on its own and
 * year to date in a quarterly report, the full year in the annual report. With `comparatives`, every report
 * also repeats the same period of the year before, as real reports do.
 */
function flow(values: Partial<Record<Period, number>>, o: { comparatives?: boolean; average?: boolean } = {}): Row[] {
  const rows: Row[] = [];
  // Year to date: the quarters added up, or averaged for a measure such as the average share count.
  const sumOfYear = (year: number, upTo: number): number | null => {
    let sum = 0;
    for (let q = 1; q <= upTo; q++) {
      const v = values[`${year}Q${q}` as Period];
      if (v === undefined) return null;
      sum += v;
    }
    return o.average ? sum / upTo : sum;
  };
  for (const key of Object.keys(values) as Period[]) {
    const { year, q, start, end } = quarterOf(key);
    const filing = { filed: plusDays(end, 40), form: q === 4 ? "10-K" : "10-Q", accn: `A-${key}` };
    const report = (y: number) => {
      const shift = (d: string) => `${y}${d.slice(4)}`;
      const own = values[`${y}Q${q}` as Period];
      const toDate = sumOfYear(y, q);
      if (q < 4 && own !== undefined) rows.push(fact(shift(start), shift(end), own, filing));
      if (q > 1 && toDate !== null) rows.push(fact(`${y}-01-01`, shift(end), toDate, filing));
    };
    report(year);
    if (o.comparatives) report(year - 1);
  }
  return rows;
}

const balance = (end: string, val: number, o: { filed?: string; form?: string } = {}): Row => fact(null, end, val, o);

/** The companyfacts shape. `shares` are the tags reported in shares rather than dollars. */
function company(usd: Record<string, Row[]>, shares: Record<string, Row[]> = {}, other: Record<string, Record<string, Row[]>> = {}): unknown {
  const tags: Record<string, { units: Record<string, Row[]> }> = {};
  for (const [tag, rows] of Object.entries(usd)) tags[tag] = { units: { USD: rows } };
  for (const [tag, rows] of Object.entries(shares)) tags[tag] = { units: { shares: rows } };
  for (const [tag, units] of Object.entries(other)) tags[tag] = { units };
  return { cik: 1, entityName: "Hand-made Co", facts: { "us-gaap": tags } };
}

const TEN_QUARTERS: Period[] = ["2024Q1", "2024Q2", "2024Q3", "2024Q4", "2025Q1", "2025Q2", "2025Q3", "2025Q4", "2026Q1", "2026Q2"];
/**
 * Ten quarters of a measure: `before` for the six quarters up to June 2025, then `now` for the newest four
 * (one value, or one per quarter). So each of the newest four quarters is compared with `before` a year earlier.
 */
const tenQuarters = (before: number, now: number | number[]): Partial<Record<Period, number>> =>
  Object.fromEntries(TEN_QUARTERS.map((p, i) => [p, i < 6 ? before : Array.isArray(now) ? now[i - 6] : now]));
const averages = (before: number, now: number) => flow(tenQuarters(before, now), { comparatives: true, average: true });

const TODAY = "2026-08-20"; // the hand-made companies' newest quarter ended 2026-06-30
const OPERATING: CompanyProfile = { sic: "7372", isEmergingGrowth: false };
const YOUNG: CompanyProfile = { sic: "2834", isEmergingGrowth: true };
const row = (f: Fundamentals, key: CheckKey) => {
  const check = f.health.checks.find((c) => c.key === key);
  return check ? check.answers.map((a) => (a === null ? "-" : a ? "T" : "F")).join("") : "(absent)";
};
const series = (rows: Row[]) => Object.fromEntries(quarterlySeries(openFacts(company({ X: rows })).get("X")).points.map((p) => [p.end, p.value]));
const at = "2026-06-30";

/** A company the standard rules can score: sales and profit for ten quarters. */
const steady = (profit2025on: number | number[], sales2025on: number | number[] = 200) =>
  company({ Revenues: flow(tenQuarters(100, sales2025on)), NetIncomeLoss: flow(tenQuarters(20, profit2025on)) });

/** A young company that loses money: sales, losses, cash and a share count. */
function youngCompany(o: { sales?: boolean; shareTag?: string; cashPerQuarter?: number } = {}) {
  const usd: Record<string, Row[]> = {
    NetIncomeLoss: flow(tenQuarters(-50, -40)),
    OperatingIncomeLoss: flow(tenQuarters(-55, -45)),
    NetCashProvidedByUsedInOperatingActivities: flow(tenQuarters(-30, o.cashPerQuarter ?? -30)),
    CashAndCashEquivalentsAtCarryingValue: ["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30"].map((end, i) => balance(end, [500, 400, 300, 200][i])),
    // It has been filing annual reports since 2021, so its share count can be compared with a year ago.
    Assets: [balance("2020-12-31", 900, { filed: "2021-03-01", form: "10-K" })],
  };
  if (o.sales !== false) usd.Revenues = flow(tenQuarters(100, 150));
  const shares = { [o.shareTag ?? "WeightedAverageNumberOfSharesOutstandingBasic"]: averages(1000, 1100) };
  return company(usd, shares);
}

/* ------------------------------------------------------------------ fixtures */

type FixtureCompany = { file: string; cik: number; name: string; sic: string | null; isEmergingGrowth: boolean };
const FIXTURE_DIR = "lib/health/fixtures";
const FIXTURE_TODAY = "2026-11-10";
const fixtureList = (): FixtureCompany[] => JSON.parse(readFileSync(`${FIXTURE_DIR}/companies.json`, "utf8")).companies;
function fixture(slug: string): { facts: unknown; profile: CompanyProfile; cik: number } {
  const c = fixtureList().find((x) => x.file === `${slug}.json`);
  if (!c) throw new Error(`no fixture called ${slug}`);
  return { facts: JSON.parse(readFileSync(`${FIXTURE_DIR}/${c.file}`, "utf8")), profile: { sic: c.sic, isEmergingGrowth: c.isEmergingGrowth }, cik: c.cik };
}
const scoreFixture = (slug: string, growthRules: boolean) => {
  const { facts, profile } = fixture(slug);
  return scoreCompany(facts, profile, { today: FIXTURE_TODAY, growthRules });
};
const summary = (f: Fundamentals) => `${f.health.ruleSet} ${f.health.verdict ?? "no score"} ${f.health.passed}/${f.health.answered}`;

export {
  at, averages, balance, company, fact, fixture, fixtureList, flow, plusDays, quarterOf, row, scoreFixture, series,
  steady, summary, tenQuarters, TEN_QUARTERS, TODAY, OPERATING, YOUNG, FIXTURE_DIR, FIXTURE_TODAY, youngCompany,
};
export type { FixtureCompany, Period, Row };
