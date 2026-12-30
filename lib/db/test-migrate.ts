import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "pg";
import { finish, test } from "../../scripts/testing";
import { migrate, readMigrations } from "./migrate";

function importBackup(target: "filings" | "news", cwd: string, url: string) {
  const tsx = createRequire(import.meta.url).resolve("tsx/cli");
  const script = fileURLToPath(new URL("../../scripts/import-rows.ts", import.meta.url));
  return promisify(execFile)(process.execPath, [tsx, script, target], {
    cwd, env: { ...process.env, DATABASE_URL: url }, timeout: 15_000,
  });
}

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.log("migration integration tests skipped: set TEST_DATABASE_URL to an empty disposable database");
    return;
  }

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const empty = await client.query<{ empty: boolean }>(
      `select to_regnamespace('bigstocks_migrations') is null
        and not exists (select from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'S'))
        and not exists (select from pg_proc where pronamespace = 'public'::regnamespace) as empty`,
    );
    if (!empty.rows[0].empty) throw new Error("TEST_DATABASE_URL must point to an empty disposable database");

    await client.query("alter default privileges in schema public grant all on tables to public");
    await client.query("alter default privileges in schema public grant all on sequences to public");
    await client.query("alter default privileges in schema public grant execute on functions to public");

    await test("dry run does not create migration history", async () => {
      const result = await migrate(client, { dryRun: true });
      assert.deepEqual(result.pending, readMigrations().map((m) => m.file));
      const { rows } = await client.query<{ history: string | null }>(
        `select to_regnamespace('bigstocks_migrations')::text as history`,
      );
      assert.equal(rows[0].history, null);
    });

    await test("baseline applies once without Supabase objects or publicly accessible tables", async () => {
      const first = await migrate(client);
      assert.deepEqual(first.applied, readMigrations().map((m) => m.file));
      const second = await migrate(client);
      assert.deepEqual(second.applied, []);
      assert.equal(second.alreadyApplied, first.applied.length);

      const { rows } = await client.query<{
        auth: string | null;
        public_grants: string;
        unprotected_tables: string;
      }>(`
        select to_regnamespace('auth')::text as auth,
          (select count(*) from pg_class c
           cross join lateral aclexplode(c.relacl) a
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S') and a.grantee = 0)::text as public_grants,
          (select count(*) from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity)::text as unprotected_tables
      `);
      assert.equal(rows[0].auth, null);
      assert.equal(rows[0].public_grants, "0");
      assert.equal(rows[0].unprotected_tables, "0");
    });

    await test("accounts, sessions, seeds and pick protection work", async () => {
      const { rows: users } = await client.query<{ id: string }>(
        `insert into public.users (email) values ('migration-test@example.invalid') returning id`,
      );
      await client.query(
        `insert into public.sessions (id_hash, user_id, expires_at) values ($1, $2, now() + interval '1 hour')`,
        ["a".repeat(64), users[0].id],
      );
      const { rows: sources } = await client.query<{ key: string; enabled: boolean }>(
        `select key, enabled from public.news_sources order by key`,
      );
      assert.equal(sources.length, 7);
      assert.equal(sources.find((s) => s.key === "benzinga")?.enabled, true);
      const { rows: picks } = await client.query<{ id: string }>(
        `insert into public.picks (ticker, company_name, kind, title, why, author, tier)
         values ('TEST', 'Test', 'pick', 'Test', 'Test', 'Test', 'free') returning id`,
      );
      await assert.rejects(client.query(`delete from public.picks where id = $1`, [picks[0].id]), /cannot be deleted/i);
    });

    await test("filings COPY decodes backup data, skips duplicates, and rejects a truncated block", async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "bigstocks-import-"));
      const backup = path.join(dir, "clean_backup.sql");
      const runImport = () => importBackup("filings", dir, url);
      const header = "COPY public.filings (title, accession, cik, form, accepted_at, filed_date, primary_url, index_url) FROM stdin;";
      const row = (n: string, title: string) => [
        title, `0000000042-26-${n}`, "42", "8-K", "2026-01-02T03:04:05Z", "2026-01-02",
        "https://www.sec.gov/Archives/test.htm", "https://www.sec.gov/Archives/test-index.htm",
      ].join("\t");

      try {
        await client.query(`insert into public.companies (cik, name) values (42, 'Test Company')`);
        writeFileSync(backup, [
          "COPY public.companies (cik, name) FROM stdin;", "42\tIgnored company row", "\\.",
          header, row("000001", String.raw`Revenue\tupdate\nNext line \\ details`), row("000002", "\\N"), "\\.", "",
        ].join("\n"));
        assert.match((await runImport()).stdout, /copied 2, inserted 2/);

        writeFileSync(backup, [header, row("000001", "Changed title"), "\\.", ""].join("\n"));
        assert.match((await runImport()).stdout, /copied 1, inserted 0/);

        writeFileSync(backup, [header, row("000003", "Truncated backup"), ""].join("\n"));
        await assert.rejects(runImport(), { stderr: /Missing COPY terminator for public\.filings/ });

        const { rows } = await client.query(`select accession, title from public.filings order by accession`);
        assert.deepEqual(rows, [
          { accession: "0000000042-26-000001", title: "Revenue\tupdate\nNext line \\ details" },
          { accession: "0000000042-26-000002", title: null },
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    await test("news COPY generates article IDs and skips duplicate source items", async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "bigstocks-import-"));
      try {
        const { rows: [existing] } = await client.query<{ id: string }>(
          `insert into public.news (source, source_item_id, title, url, published_at)
           values ('benzinga', 'existing-item', 'Original title', 'https://example.invalid/original', now())
           returning id`,
        );
        writeFileSync(path.join(dir, "clean_backup.sql"), [
          "COPY public.news (id, source, source_item_id, title, url, published_at) FROM stdin;",
          `${existing.id}\tbenzinga\tnew-item\tImported title\thttps://example.invalid/imported\t2026-01-02T03:04:05Z`,
          "99999\tbenzinga\texisting-item\tDuplicate title\thttps://example.invalid/duplicate\t2026-01-02T03:04:05Z",
          "\\.", "",
        ].join("\n"));
        assert.match((await importBackup("news", dir, url)).stdout, /copied 2, inserted 1/);
        assert.match((await importBackup("news", dir, url)).stdout, /copied 2, inserted 0/);

        const { rows } = await client.query<{ id: string; source_item_id: string; title: string }>(
          `select id, source_item_id, title from public.news order by source_item_id`,
        );
        assert.deepEqual(rows.map(({ source_item_id, title }) => [source_item_id, title]), [
          ["existing-item", "Original title"],
          ["new-item", "Imported title"],
        ]);
        assert.equal(rows[0].id, existing.id);
        assert.notEqual(rows[1].id, existing.id);
        assert.notEqual(rows[1].id, "99999");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    await test("a failed migration rolls back its changes and is not recorded", async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "bigstocks-migrate-"));
      try {
        writeFileSync(path.join(dir, "20990101000000_failure.sql"), "create table public.migration_rollback_test (id int); select 1/0;");
        await assert.rejects(migrate(client, { dir, attempts: 1 }), /division by zero/);
        const { rows } = await client.query<{ table_name: string | null; recorded: boolean }>(
          `select to_regclass('public.migration_rollback_test')::text as table_name,
             exists (select from bigstocks_migrations.schema_migrations where version = '20990101000000') as recorded`,
        );
        assert.equal(rows[0].table_name, null);
        assert.equal(rows[0].recorded, false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  } finally {
    await client.end();
  }
  if (!finish("migration integration tests")) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error("migration integration tests failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
