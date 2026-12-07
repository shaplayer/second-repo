import "./load-env";
import { db } from "../lib/db";
import { describeTarget, parseArgs } from "../lib/db/target";
import { contentPeriod, generateContent, openRouterAgent } from "../lib/content/agents";

async function main() {
  const { values, rest } = parseArgs(process.argv.slice(2), {
    values: ["period", "end"],
  });
  if (rest.length) throw new Error("Unexpected positional arguments.");
  const mode = values.get("period") ?? "hourly";
  const end = values.has("end") ? new Date(values.get("end")!) : new Date();
  const period = contentPeriod(mode, end);
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  console.log(JSON.stringify({ database: describeTarget(process.env.DATABASE_URL).label, mode, period }, null, 2));
  const provider = openRouterAgent();
  const pool = db();
  const client = await pool.connect();
  try {
    await client.query("begin transaction read only");
    const result = await generateContent(client, mode, { ...provider, end });
    await client.query("rollback");
    console.log(JSON.stringify(result, null, 2));
    console.log("Database was queried read-only; generated results were not saved.");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Content generation failed:", error);
  process.exitCode = 1;
});
