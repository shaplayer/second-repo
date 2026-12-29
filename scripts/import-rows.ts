import "./load-env";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { DatabaseError, Pool } from "pg";
import { inTransaction } from "../lib/alerts/subscriptions";
import { connectionConfig } from "../lib/db/connect";

async function main(): Promise<void> {
  const [target, ...extra] = process.argv.slice(2);
  if (extra.length > 0 || (target !== "companies" && target !== "filings" && target !== "news")) {
    throw new Error("Usage: npm run db:import -- <companies|filings|news>");
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL (in .env or the environment)");
  const db = new Pool({ ...connectionConfig(url), max: 1 });
  const input = createReadStream("clean_backup.sql");
  const lines = createInterface({ input, crlfDelay: Infinity });
  let table: string | undefined;
  let columnCount = 0;
  let rowNumber = 0;

  // try catch db reads and imports
  try {
    for await (const line of lines) {
      if (table === undefined) {
        const header = /^COPY (.+) \(([^)]+)\) FROM stdin;$/.exec(line);
        if (header) {
          table = header[1];
          if (table === "public.companies" || table === "public.filings" || table === "public.news") columnCount = header[2].split(",").length;
        }
      } else if (line === "\\.") {
        if (table === "public.companies" || table === "public.filings" || table === "public.news") return;
        table = undefined;
      } else if (table === "public.companies" || table === "public.filings" || table === "public.news") {
        rowNumber++;
        if (line.split("\t").length !== columnCount) {
          throw new Error(`Malformed COPY row ${rowNumber} in ${table}`);
        }
        if (!process.stdout.write(`${line}\n`)) await once(process.stdout, "drain");
        await inTransaction(db, async (client) => {
          const values = line.split("\t").map(v => v === "\\N" ? 'NULL' : `'${v.replace(/'/g, "''")}'`);
          let q = '';
          switch(table) {
            case 'public.companies':
              q = `INSERT INTO public.companies VALUES (${values.join(", ")}) ON CONFLICT ON CONSTRAINT companies_pkey DO NOTHING`;
              break;
            case 'public.filings':
              q = `INSERT INTO public.filings VALUES (${values.join(", ")}) ON CONFLICT ON CONSTRAINT filings_pkey DO NOTHING`;
              break;
            case 'public.news':
              q = `INSERT INTO public.news VALUES (${values.join(", ")}) ON CONFLICT ON CONSTRAINT news_pkey DO NOTHING`;
              break;
          }
          console.log(q);
          await client.query(q);
        });
      }
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

main().catch((error: unknown) => {
  console.error("[rows-import] import failed:", error instanceof Error ? error.message : error);
  if (error instanceof DatabaseError && error.code === "23503" && error.detail) {
    console.error("[rows-import]", error.detail);
  }
  process.exitCode = 1;
});
