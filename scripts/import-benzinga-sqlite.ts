import "./load-env";
import { resolve } from "node:path";
import { Pool } from "pg";
import { connectionConfig } from "../lib/db/connect";
import { describeTarget, parseArgs } from "../lib/db/target";
import { runBenzingaSqlite } from "../lib/ingest/benzinga-sqlite";

function syncIntervalMs(): number {
  const seconds = Number(process.env.BENZINGA_SQLITE_SYNC_INTERVAL_SEC ?? "600");
  if (!Number.isInteger(seconds) || seconds < 1 || seconds * 1000 > 2_147_483_647) {
    throw new Error("BENZINGA_SQLITE_SYNC_INTERVAL_SEC must be a whole number from 1 to 2147483");
  }
  return seconds * 1000;
}

async function main(): Promise<void> {
  const { flags, rest } = parseArgs(process.argv.slice(2), { flags: ["yes", "watch"] });
  if (!flags.has("yes") || rest.length) throw new Error("Run npm run db:import:sqlite -- --yes (add --watch to repeat)");
  const intervalMs = flags.has("watch") ? syncIntervalMs() : undefined;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL (in .env or the environment)");
  const source = resolve(process.env.BENZINGA_SQLITE_PATH ?? "database.sqlite");
  const db = new Pool({ ...connectionConfig(url), max: 1 });
  db.on("error", (error) => console.error(`[benzinga-sqlite] idle database connection closed: ${error.message}`));
  const stop = new AbortController();
  const onSignal = (signal: NodeJS.Signals) => {
    console.log(`[benzinga-sqlite] ${signal}: stopping after any active batch`);
    stop.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    console.log(`[benzinga-sqlite] Importing ${source} into ${describeTarget(url).label}`);
    if (intervalMs !== undefined) console.log(`[benzinga-sqlite] Waiting ${intervalMs / 1000}s between passes`);
    for await (const { read, inserted } of runBenzingaSqlite(db, source, stop.signal, intervalMs)) {
      console.log(`[benzinga-sqlite] Read ${read} Benzinga rows; inserted ${inserted} new articles`);
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error("[benzinga-sqlite] import failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
