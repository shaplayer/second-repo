import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { finish, test } from "../../scripts/testing";
import { migrate, readMigrations } from "./migrate";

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
