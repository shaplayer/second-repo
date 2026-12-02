/** Tests for the plain-English filing labels and headlines. Run with `npm test`. */
import assert from "node:assert/strict";
import { filingCategory, formLabel, formWithCode, plainHeadline } from "./plain";
import { finish, test } from "../scripts/testing";

async function main() {
  console.log("plain filing tests");

  await test("filing categories include earnings sections and listed-company share sales", () => {
    assert.equal(filingCategory({ form: "10-Q" }), "earnings");
    assert.equal(filingCategory({ form: "8-K", items: ["9.01", "2.02"] }), "earnings");
    assert.equal(filingCategory({ form: "6-K", items: ["2.02"] }), "earnings");
    assert.equal(filingCategory({ form: "8-K/A", items: ["5.02"] }), "news");
    assert.equal(filingCategory({ form: "4" }), "insider");
    assert.equal(filingCategory({ form: "S-1" }, { listed: true }), "news");
    assert.equal(filingCategory({ form: "13F-HR" }), null);
  });

  await test("form labels use plain names and distinguish corrected or listed-company filings", () => {
    assert.equal(formLabel(" 10-q "), "Quarterly report");
    assert.equal(formLabel("8-K/A"), "Company news (corrected)");
    assert.equal(formLabel("S-1"), "IPO filing");
    assert.equal(formLabel("S-1", { listed: true }), "New shares");
    assert.equal(formLabel("NPORT-P"), null);
  });

  await test("form codes appear in brackets and corrected status stays in the code", () => {
    assert.equal(formWithCode("10-Q"), "Quarterly report (10-Q)");
    assert.equal(formWithCode("8-K/A"), "Company news (8-K/A)");
    assert.equal(formWithCode(" nport-p "), "NPORT-P");
  });

  await test("headlines prioritize meaningful 8-K items and fall back safely", () => {
    assert.equal(
      plainHeadline({ form: "8-K", items: ["9.01", "5.02", "2.02", "1.01"] }),
      "Released earnings results · Signed a major agreement",
    );
    assert.equal(plainHeadline({ form: "8-K", items: ["9.01"] }), "Company news announced");
    assert.equal(plainHeadline({ form: "8-K/A", items: ["5.02"] }), "Executive or board change (corrected)");
    assert.equal(plainHeadline({ form: "10-Q" }), "Quarterly report filed");
    assert.equal(plainHeadline({ form: "13F-HR" }), "New SEC filing");
  });

  if (!finish("plain filing tests")) process.exit(1);
}

main();
