import assert from "node:assert/strict";
import { finish, test } from "../../scripts/testing";
import { parseSecArchiveUrl, secIndexUrl } from "../backfill/mapping";

async function main() {
  await test("SEC archive links give the company and accession numbers; anything else is refused", () => {
    assert.deepEqual(
      parseSecArchiveUrl("https://www.sec.gov/Archives/edgar/data/320193/000032019326000018/aapl-20260627.htm"),
      { cik: 320193, accession: "0000320193-26-000018" },
    );
    assert.deepEqual(
      parseSecArchiveUrl("https://www.sec.gov/Archives/edgar/data/9000001/000900000126000041/0009000001-26-000041-index.htm"),
      { cik: 9000001, accession: "0009000001-26-000041" },
    );
    assert.equal(parseSecArchiveUrl("https://example.com/Archives/edgar/data/1/000000000126000001/x.htm"), null);
    assert.equal(parseSecArchiveUrl("http://www.sec.gov/Archives/edgar/data/1/000000000126000001/x.htm"), null);
    assert.equal(parseSecArchiveUrl("https://www.sec.gov.evil.example/Archives/edgar/data/1/000000000126000001/"), null);
    assert.equal(parseSecArchiveUrl("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent"), null);
    assert.equal(parseSecArchiveUrl(null), null);
    assert.equal(
      secIndexUrl(320193, "0000320193-26-000018"),
      "https://www.sec.gov/Archives/edgar/data/320193/000032019326000018/0000320193-26-000018-index.htm",
    );
  });

  if (!finish("test-archive-links.ts")) process.exit(1);
}

main().catch((error: unknown) => { console.error(error); process.exit(1); });
