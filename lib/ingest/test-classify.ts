import assert from "node:assert/strict";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { classifyFilings } from "./classify";
import { result } from "./test-support";

async function main() {
  await test("classifies earnings and IPO filings and only fills missing categories", async () => {
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("select f.accession")) {
        assert.equal(values[1], 2);
        return result([
          { accession: "one", form: "8-K/A", items: ["2.02"], listed: true },
          { accession: "two", form: "S-1", items: [], listed: false },
        ]);
      }
      assert.match(sql, /f\.category is null/);
      assert.deepEqual(JSON.parse(String(values[0])), [
        { accession: "one", category: "earnings" }, { accession: "two", category: "ipo" },
      ]);
      return result([{}, {}]);
    });
    assert.equal(await classifyFilings(db, 2), 2);
  });
  await test("empty selection does not issue an update", async () => {
    let queries = 0;
    const db = fakeDb(async () => { queries++; return result(); });
    assert.equal(await classifyFilings(db, 0), 0);
    assert.equal(queries, 1);
  });
  if (!finish("ingest classify")) process.exit(1);
}
main();
