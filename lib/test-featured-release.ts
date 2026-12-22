/** Tests for the sponsored homepage release. Run with `npm test`. */
import assert from "node:assert/strict";
import { featuredRelease } from "./featured-release";
import { finish, test } from "../scripts/testing";

async function main() {
  console.log("featured release tests");

  const release = {
    ticker: "TEST", date: "Jan 1, 2027", headline: "h", summary: "s", pageUrl: "/", releaseUrl: "/", disclosureUrl: "/",
    image: "/", paidBy: "Paid for by Test: $1 cash.", endsAt: "2027-01-02T05:00:00Z",
  };

  await test("the release shows until the campaign ends, then disappears", () => {
    assert.equal(featuredRelease(Date.parse("2027-01-02T04:59:59Z"), release), release);
    assert.equal(featuredRelease(Date.parse("2027-01-02T05:00:00Z"), release), null);
    assert.equal(featuredRelease(Date.parse("2026-12-22T00:00:00Z"), null), null);
  });

  await test("a live release always says who paid and how much", () => {
    const live = featuredRelease(0);
    if (live) assert.match(live.paidBy, /^Paid for by .+\$[\d,]+/);
  });

  if (!finish("featured release tests")) process.exit(1);
}

void main();
