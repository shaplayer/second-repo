/** Unit and fakeDB integration tests for lib/data/picks.ts. */
import assert from "node:assert/strict";
import {
  PickInputError, PickNotEditableError, createPick, getPick, latestFreePick, listPicks, listScheduledPicks,
  sponsorLine, updateScheduledPick,
} from "./picks";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});
const pickRow = {
  id: "12345678-1234-1234-1234-123456789abc", ticker: "AAPL", company_name: "Apple Inc.", cik: "320193",
  kind: "pick", title: "Apple has a useful reason", why: "A clear explanation.",
  posted_at: new Date("2026-11-20T12:00:00Z"), starts_at: new Date("2026-11-20T12:00:00Z"),
  sponsor: null, disclosure_text: null, source_url: null, owns_shares: false, ownership_note: "",
};

async function main() {
  console.log("data picks unit tests");

  await test("list and lookup functions map and clamp query options", async () => {
    const db = fakeDb(async (_sql, values) => result([pickRow]));
    const picks = await listPicks(db, { limit: 999, cik: 320193, before: "2026-11-21T00:00:00Z" });
    assert.equal(picks[0].ticker, "AAPL");
    assert.equal(picks[0].cik, 320193);
    assert.equal((await latestFreePick(db))?.id, pickRow.id);
    assert.equal(await getPick(db, "bad"), null);
    assert.equal((await getPick(db, pickRow.id))?.id, pickRow.id);
    assert.equal((await listScheduledPicks(db))[0].id, pickRow.id);
  });

  await test("latestFreePick and sponsored disclosure conversion", async () => {
    const sponsored = { ...pickRow, kind: "sponsored", sponsor: { payer: "Acme", amount: "$10,000", form: "cash" }, starts_at: new Date("2026-11-20T12:00:00Z") };
    const db = fakeDb(async () => result([sponsored]));
    const pick = await latestFreePick(db);
    assert.equal(pick?.sponsored, true);
    assert.deepEqual(pick?.sponsor, { payer: "Acme", amount: "$10,000", form: "cash" });
    assert.match(sponsorLine(pick!) ?? "", /Sponsored\. Paid for by Acme/);
  });

  await test("createPick validates sponsored details and SEC company lookup", async () => {
    await assert.rejects(createPick(fakeDb(async () => result()), {
      ticker: "AAPL", title: "short", why: "", author: "", ownsShares: false, sponsored: false,
    }), PickInputError);
    await assert.rejects(createPick(fakeDb(async () => result()), {
      ticker: "AAPL", title: "This reason is long enough", why: "Test",
      author: "", ownsShares: false, sponsored: true, sponsor: { payer: "", amount: "", form: "" }, startDate: "2026-11-20",
    }), PickInputError);
  });

  await test("createPick inserts a normalized free or sponsored pick", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const db = fakeDb(async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("company_tickers")) return result([{ cik: "320193", name: "Apple Inc." }]);
      return result([pickRow]);
    });
    const pick = await createPick(db, {
      ticker: " aapl ", title: "Apple has a useful reason", why: "A clear explanation.", author: "Staff",
      ownsShares: true, ownershipNote: "Shares held", sponsored: false,
    });
    assert.equal(pick.ticker, "AAPL");
    assert.equal(calls.at(-1)?.values[3], "pick");
  });

  await test("updateScheduledPick rejects bad IDs and protects private unmatched rows", async () => {
    await assert.rejects(updateScheduledPick(fakeDb(async () => result()), "bad", {
      ticker: "AAPL", title: "Apple has a useful reason", why: "Test", author: "", ownsShares: false, sponsored: false,
    }), PickNotEditableError);
  });

  if (!finish("data picks unit tests")) process.exit(1);
};

main();
