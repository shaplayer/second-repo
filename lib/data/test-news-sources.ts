/** Unit and fakeDB integration tests for lib/data/news-sources.ts. */
import assert from "node:assert/strict";
import { NewsSourceInputError, listNewsSources, parseNewsSourceUpdate, updateNewsSource } from "./news-sources";
import { finish, test } from "../../scripts/testing";
import { fakeDb } from "../../scripts/testing-fake-db";

const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});

async function main() {
  console.log("data news-sources unit tests");

  await test("listNewsSources reads sources newest without local filtering", async () => {
    const db = fakeDb(async (sql) => {
      assert.match(sql, /from public\.news_sources order by name, key/);
      return result([{ key: "benzinga", name: "Benzinga", enabled: true, can_store_body: true, can_summarize: true, terms_note: "allowed" }]);
    });
    assert.deepEqual((await listNewsSources(db))[0], {
      key: "benzinga", name: "Benzinga", enabled: true, can_store_body: true, can_summarize: true, terms_note: "allowed",
    });
  });

  await test("news source updates validate keys, SEC protection and terms", () => {
    assert.throws(() => parseNewsSourceUpdate({ key: "SEC", settings: {}, original: {} }), NewsSourceInputError);
    assert.throws(() => parseNewsSourceUpdate({
      key: "sec", settings: { enabled: true, can_store_body: false, can_summarize: false, terms_note: "terms" },
      original: { enabled: true, can_store_body: false, can_summarize: false, terms_note: "terms" },
    }), /SEC source/);
    assert.throws(() => parseNewsSourceUpdate({
      key: "benzinga", settings: { enabled: true, can_store_body: false, can_summarize: false, terms_note: " " },
      original: { enabled: false, can_store_body: false, can_summarize: false, terms_note: null },
    }), /terms note/);
  });

  await test("parseNewsSourceUpdate trims the terms note", () => {
    const original = { enabled: false, can_store_body: false, can_summarize: false, terms_note: null };
    const out = parseNewsSourceUpdate({
      key: "benzinga",
      settings: { enabled: false, can_store_body: false, can_summarize: false, terms_note: "  Allowed  " },
      original,
    });
    assert.deepEqual(out.settings.terms_note, "Allowed");
  });

  await test("updateNewsSource applies an optimistic check and returns null on conflict", async () => {
    let calls = 0;
    const db = fakeDb(async (sql, values) => {
      calls++;
      assert.match(sql, /update public\.news_sources/);
      assert.deepEqual(values.slice(0, 5), ["benzinga", true, true, true, "licensed"]);
      return result(calls === 1 ? [{ key: "benzinga", name: "Benzinga", enabled: true, can_store_body: true, can_summarize: true, terms_note: "licensed" }] : []);
    });
    const update = parseNewsSourceUpdate({
      key: "benzinga",
      settings: { enabled: true, can_store_body: true, can_summarize: true, terms_note: "licensed" },
      original: { enabled: false, can_store_body: false, can_summarize: false, terms_note: null },
    });
    assert.equal((await updateNewsSource(db, update))?.key, "benzinga");
    assert.equal(await updateNewsSource(db, update), null);
  });

  if (!finish("data news-sources unit tests")) process.exit(1);
}

main();
