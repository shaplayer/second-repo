/**
 * Apply database migrations (db/migrations/*.sql) to the database in DATABASE_URL.
 *
 *   npm run db:migrate -- --dry-run                    # list what would run, change nothing
 *   npm run db:migrate -- --yes                        # apply
 * It refuses to change anything without --yes.
 */
import "./load-env";
import { Client } from "pg";
import { migrate } from "../lib/db/migrate";
import { connectionConfig } from "../lib/db/connect";
import { describeTarget, parseArgs } from "../lib/db/target";

async function main() {
  const { flags } = parseArgs(process.argv.slice(2), { flags: ["dry-run", "yes"] });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL (in .env or the environment)");
  const target = describeTarget(url);
  const dryRun = flags.has("dry-run");
  console.log(`Database: ${target.label}${dryRun ? " (dry run: nothing will change)" : ""}`);
  if (!dryRun && !flags.has("yes")) {
    throw new Error("This would change the database. Look at --dry-run first, take a backup (docs/RUNBOOK.md), then run again with --yes.");
  }
  const client = new Client(connectionConfig(url));
  await client.connect();
  try {
    const r = await migrate(client, { dryRun, log: (l) => console.log("  " + l) });
    console.log(
      dryRun
        ? `${r.pending.length} to apply, ${r.alreadyApplied} already applied.`
        : `Applied ${r.applied.length}, ${r.alreadyApplied} were already applied.`,
    );
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  const message = (e as Error).message;
  console.error("db:migrate failed:", message);
  if (/^20261225000000_baseline\.sql failed/.test(message) && /already exists/.test(message)) {
    console.error(
      "The baseline is for a new database; this database already contains conflicting objects.\n" +
        "Use an empty database or migrate existing data separately. The baseline was rolled back.",
    );
  }
  process.exit(1);
});
