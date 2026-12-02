import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finish, test } from "../../scripts/testing";
import { normalizeTicker, parseTickerFile, tvSymbol } from "./companies";

async function main() {
  await test("tickers are normalised to BRK.B style", () => {
    assert.equal(normalizeTicker("brk-b"), "BRK.B");
    assert.equal(normalizeTicker(" $aapl "), "AAPL");
    assert.equal(normalizeTicker("BAD TICKER!"), null);
    assert.equal(normalizeTicker(""), null);
    assert.equal(normalizeTicker(null), null);
    assert.equal(normalizeTicker("TOOLONGTICKER"), null);
  });

  await test("TradingView symbols: Nasdaq and OTC get a prefix, NYSE is left for TradingView to resolve", () => {
    assert.equal(tvSymbol("AAPL", "Nasdaq"), "NASDAQ:AAPL");
    assert.equal(tvSymbol("CPLMF", "OTC"), "OTC:CPLMF");
    assert.equal(tvSymbol("BRK.B", "NYSE"), "BRK.B");
    assert.equal(tvSymbol("NOEX", null), null);
  });

  await test("the SEC ticker file: first ticker is the main one, bad lines are skipped and counted", () => {
    const p = parseTickerFile(JSON.parse(readFileSync("scripts/fixtures/company_tickers_exchange.sample.json", "utf8")));
    assert.equal(p.tickers.length, 10);
    assert.equal(p.companies, 8);
    assert.deepEqual(p.skipped.map((s) => s.reason).sort(), ["bad CIK", "bad ticker", "ticker listed twice"]);
    const by = new Map(p.tickers.map((t) => [t.ticker, t]));
    assert.equal(by.get("GOOGL")!.isPrimary, true);
    assert.equal(by.get("GOOG")!.isPrimary, false);
    assert.equal(by.get("BRK.B")!.isPrimary, true);
    assert.equal(by.get("BRK.A")!.cik, 1067983);
    assert.equal(by.get("NOEX")!.exchange, null);
    assert.throws(() => parseTickerFile({ nope: true }), /Not the SEC ticker file/);
    assert.throws(() => parseTickerFile({ fields: ["cik", "name"], data: [] }), /no "ticker" column/);
  });

  if (!finish("test-companies.ts")) process.exit(1);
}

main().catch((error: unknown) => { console.error(error); process.exit(1); });
