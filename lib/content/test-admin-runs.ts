import assert from "node:assert/strict";
import { applyRunAction, createRun, deleteRun, generationInput, listRuns, queueGeneration, runAction, runDelete, runInput } from "./admin-runs";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { DELETE, GET, PATCH, POST } from "../../app/api/admin/content/runs/route";
import { POST as generate } from "../../app/api/admin/content/generate/route";
import { presetRange, type RunPreset } from "./run-presets";

const id = "550e8400-e29b-41d4-a716-446655440000";
const result = (rows: Record<string, unknown>[] = []) => ({
  command: "UPDATE", rowCount: rows.length, oid: 0, fields: [], rows,
});

async function main() {
  await test("preset ranges cover the requested rolling durations", () => {
    const now = new Date("2026-12-08T06:42:05.789Z");
    const durations: [RunPreset, number][] = [
      ["quarter_hour", 15], ["hourly", 60], ["daily", 24 * 60], ["weekly", 7 * 24 * 60],
    ];
    for (const [preset, minutes] of durations) {
      const { start, end } = presetRange(preset, now);
      assert.equal(end.toISOString(), "2026-12-08T06:42:05.000Z");
      assert.equal(end.getTime() - start.getTime(), minutes * 60000);
      assert.equal(runInput.safeParse({ preset, start: start.toISOString(), end: end.toISOString(), instructions: "" }).success, true);
    }
    assert.equal(now.getMilliseconds(), 789);
  });

  await test("validates ranges and rejects malformed updates", () => {
    const input = { preset: "daily", start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z", instructions: "" };
    assert.equal(runInput.safeParse(input).success, true);
    assert.equal(runInput.safeParse({ ...input, end: input.start }).success, false);
    assert.equal(runInput.safeParse({ ...input, start: "not a date" }).success, false);
    assert.equal(runAction.safeParse({ action: "save-drafts", id, revision: 1, drafts: { x: "x" } }).success, false);
    assert.equal(runDelete.safeParse({ id, revision: 1 }).success, true);
    assert.equal(runDelete.safeParse({ id, revision: 0 }).success, false);
    assert.equal(runDelete.safeParse({ id: "invalid", revision: 1 }).success, false);
    assert.equal(generationInput.safeParse({ id, revision: 0, stage: "social" }).success, false);
  });

  await test("deletes only the matching run revision", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /delete from public\.admin_content_runs/);
      assert.match(sql, /where id = \$1 and revision = \$2 returning id/);
      assert.deepEqual(values, [id, 4]);
      return result([{ id }]);
    });
    assert.deepEqual(await deleteRun(db, { id, revision: 4 }), { id });

    const staleDb = fakeDb(async (_sql, values) => {
      assert.deepEqual(values, [id, 4]);
      return result();
    });
    assert.equal(await deleteRun(staleDb, { id, revision: 4 }), null);
  });

  await test("social generation queues only matching approved real runs", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /revision = \$2/);
      assert.match(sql, /approved_at is not null/);
      assert.match(sql, /social_output is null/);
      assert.match(sql, /provenance = 'real'/);
      assert.match(sql, /not in \('queued', 'working'\)/);
      assert.deepEqual(values.slice(0, 2), [id, 3]);
      assert.equal(values[2], "social");
      return result();
    });
    assert.equal(await queueGeneration(db, { id, revision: 3, stage: "social" }), null);
  });

  await test("creates and lists runs without limiting them to the creator", async () => {
    const input = { preset: "daily" as const, start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z", instructions: "Focus on filings" };
    const db = fakeDb(async (sql, values) => {
      if (sql.includes("insert into")) {
        assert.deepEqual(values, [id, input.preset, input.start, input.end, input.instructions]);
        return result([{ id, instructions: input.instructions }]);
      }
      assert.match(sql, /from public\.admin_content_runs order by/);
      assert.deepEqual(values, []);
      return result([{ id, instructions: input.instructions }]);
    });
    assert.equal((await createRun(db, input, id)).instructions, input.instructions);
    assert.equal((await listRuns(db))[0].id, id);
  });

  await test("summary generation queues rather than saving a placeholder", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /revision = \$2 and provenance = 'real' and summary is null/);
      assert.equal(values[2], "summary");
      return result([{ id, generation_status: "queued" }]);
    });
    assert.equal((await queueGeneration(db, { id, revision: 1, stage: "summary" }))?.generation_status, "queued");
  });

  await test("approval and draft updates use guarded optimistic writes", async () => {
    const db = fakeDb(async (sql, values) => {
      assert.match(sql, /revision = \$2/);
      assert.deepEqual(values.slice(0, 2), [id, 2]);
      if (sql.includes("approved_at = now()")) assert.match(sql, /summary is not null and approved_at is null/);
      else assert.match(sql, /social_output is not null/);
      return result();
    });
    assert.equal(await applyRunAction(db, { action: "approve", id, revision: 2 }), null);
    assert.equal(await applyRunAction(db, { action: "save-drafts", id, revision: 2, drafts: { x: "x", redditTitle: "title", redditBody: "body" } }), null);
  });

  await test("routes reject cross-site mutations and unauthenticated access", async () => {
    delete process.env.DATABASE_URL;
    const crossSite = () => new Request("http://localhost/api/admin/content/runs", { method: "POST", headers: { "sec-fetch-site": "cross-site" } });
    const crossSiteDelete = () => new Request("http://localhost/api/admin/content/runs", { method: "DELETE", headers: { "sec-fetch-site": "cross-site" } });
    assert.equal((await POST(crossSite())).status, 403);
    assert.equal((await PATCH(crossSite())).status, 403);
    assert.equal((await DELETE(crossSiteDelete())).status, 403);
    assert.equal((await generate(crossSite())).status, 403);
    assert.equal((await GET()).status, 403);
    assert.equal((await POST(new Request("http://localhost", { method: "POST" }))).status, 403);
    assert.equal((await PATCH(new Request("http://localhost", { method: "PATCH" }))).status, 403);
    assert.equal((await DELETE(new Request("http://localhost", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, revision: 1 }),
    }))).status, 403);
    assert.equal((await generate(new Request("http://localhost", { method: "POST" }))).status, 403);
  });

  if (!finish("admin content runs")) process.exit(1);
}

void main();
