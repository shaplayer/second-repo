/**
 * Applies the SQL files in db/migrations/ in order, once each.
 *
 * History is kept in bigstocks_migrations.schema_migrations. Each file runs in its own transaction:
 * it either applies completely or not at all.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Client } from "pg";

export type Migration = { version: string; name: string; file: string; sql: string };
export type MigrateResult = { applied: string[]; alreadyApplied: number; pending: string[] };

const FILE_RE = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const LOCK_ID = 74_219_100;

export function readMigrations(dir = path.join(process.cwd(), "db/migrations")): Migration[] {
  const out: Migration[] = [];
  for (const file of readdirSync(dir).sort()) {
    const m = FILE_RE.exec(file);
    if (!m) {
      if (file.endsWith(".sql")) throw new Error(`Migration file name must look like 20261112200000_name.sql: ${file}`);
      continue;
    }
    out.push({ version: m[1], name: m[2], file, sql: readFileSync(path.join(dir, file), "utf8") });
  }
  const versions = new Set(out.map((m) => m.version));
  if (versions.size !== out.length) throw new Error("Two migration files share the same version number");
  return out;
}

export type MigrateOptions = {
  dir?: string;
  dryRun?: boolean;
  log?: (line: string) => void;
  /**
   * How long one statement may wait for a table that something else is using (default 5 seconds).
   * Without a limit, a waiting migration makes every later query on that table wait behind it,
   * which stalls the live site.
   */
  lockTimeoutMs?: number;
  /** How many times a file is tried when it had to give way to other activity (default 4). */
  attempts?: number;
  /** Pause before the next try, in milliseconds (default 3000). */
  retryWaitMs?: number;
};

/** Postgres's codes for "gave up waiting for a lock" and "chosen to give way in a deadlock": safe to try again. */
const GAVE_WAY = new Set(["55P03", "40P01"]);

export async function migrate(client: Client, opts: MigrateOptions = {}): Promise<MigrateResult> {
  const log = opts.log ?? (() => {});
  const all = readMigrations(opts.dir);
  const result: MigrateResult = { applied: [], alreadyApplied: 0, pending: [] };
  await client.query(`select pg_advisory_lock($1)`, [LOCK_ID]);
  try {
    const { rows: there } = await client.query<{ there: boolean }>(
      `select to_regclass('bigstocks_migrations.schema_migrations') is not null as there`,
    );
    if (!opts.dryRun && !there[0].there) {
      await client.query(`create schema if not exists bigstocks_migrations`);
      await client.query(
        `create table if not exists bigstocks_migrations.schema_migrations
          (version text primary key, name text not null, applied_at timestamptz not null default now())`,
      );
    }
    const done = new Set(
      there[0].there
        ? (await client.query<{ version: string }>(`select version from bigstocks_migrations.schema_migrations`)).rows.map((r) => r.version)
        : [],
    );
    for (const m of all) {
      if (done.has(m.version)) {
        result.alreadyApplied++;
        continue;
      }
      if (opts.dryRun) {
        result.pending.push(m.file);
        log(`would apply: ${m.file}`);
        continue;
      }
      const attempts = Math.max(1, opts.attempts ?? 4);
      for (let attempt = 1; ; attempt++) {
        await client.query("begin");
        try {
          await client.query(`select set_config('lock_timeout', $1, true)`, [`${Math.max(0, Math.floor(opts.lockTimeoutMs ?? 5000))}ms`]);
          await client.query(m.sql);
          await client.query(
            `insert into bigstocks_migrations.schema_migrations (version, name) values ($1, $2)`,
            [m.version, m.name],
          );
          await client.query("commit");
          break;
        } catch (e) {
          await client.query("rollback").catch(() => {});
          const busy = GAVE_WAY.has((e as { code?: string }).code ?? "");
          if (busy && attempt < attempts) {
            log(`waiting: ${m.file} needs a table that is in use right now (try ${attempt} of ${attempts}); nothing was changed`);
            await new Promise((r) => setTimeout(r, opts.retryWaitMs ?? 3000));
            continue;
          }
          throw new Error(
            `${m.file} failed and was rolled back: ${(e as Error).message}` +
              (busy ? ". A table it needs stayed in use. Nothing was changed by this file; run the command again at a quieter moment, and not while a backup is running." : ""),
          );
        }
      }
      result.applied.push(m.file);
      log(`applied: ${m.file}`);
    }
    return result;
  } finally {
    await client.query(`select pg_advisory_unlock($1)`, [LOCK_ID]).catch(() => {});
  }
}
