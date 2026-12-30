import "./load-env";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { DatabaseError, escapeIdentifier, Pool } from "pg";
import { from as copyFrom } from "pg-copy-streams";
import { inTransaction } from "../lib/alerts/subscriptions";
import { connectionConfig } from "../lib/db/connect";

async function findCopyColumns(lines: AsyncIterator<string>, targetTable: string): Promise<string | undefined> {
  let table: string | undefined;
  for (let next = await lines.next(); !next.done; next = await lines.next()) {
    const line = next.value;
    if (table === undefined) {
      const header = /^COPY (.+) \(([^)]+)\) FROM stdin;$/.exec(line);
      if (!header) continue;
      table = header[1];
      if (table === targetTable) return header[2];
    } else if (line === "\\.") {
      table = undefined;
    }
  }
}

async function* recordRows(lines: AsyncIterable<string>, table: string): AsyncGenerator<string> {
  for await (const line of lines) {
    if (line === "\\.") return;
    yield `${line}\n`;
  }
  throw new Error(`Missing COPY terminator for ${table} in clean_backup.sql`);
}

async function copyFilings(db: Pool, columnList: string, lines: AsyncIterable<string>): Promise<void> {
  const columns = columnList.split(",").map((column) => column.trim());
  if (columns.some((column) => !/^[a-z_][a-z0-9_]*$/.test(column))) {
    throw new Error("Invalid column list in public.filings COPY header");
  }
  const names = columns.map(escapeIdentifier).join(", ");
  const { copied, inserted } = await inTransaction(db, async (client) => {
    await client.query(`CREATE TEMP TABLE filings_import ON COMMIT DROP AS
      SELECT ${names} FROM public.filings WITH NO DATA`);
    const copy = client.query(copyFrom(`COPY pg_temp.filings_import (${names}) FROM STDIN`));
    await pipeline(recordRows(lines, "public.filings"), copy);
    const result = await client.query(`INSERT INTO public.filings (${names})
      SELECT ${names} FROM pg_temp.filings_import
      ON CONFLICT ON CONSTRAINT filings_pkey DO NOTHING`);
    return { copied: copy.rowCount, inserted: result.rowCount };
  });
  console.log(`[rows-import] filings: copied ${copied}, inserted ${inserted}`);
}

async function copyNews(db: Pool, columnList: string, lines: AsyncIterable<string>): Promise<void> {
  const columns = columnList.split(",").map((column) => column.trim());
  if (columns.some((column) => !/^[a-z_][a-z0-9_]*$/.test(column))) {
    throw new Error("Invalid column list in public.news COPY header");
  }
  const names = columns.map(escapeIdentifier).join(", ");
  const insertNames = columns.filter((column) => column !== "id").map(escapeIdentifier).join(", ");
  if (!insertNames) throw new Error("No insertable columns in public.news COPY header");
  const { copied, inserted } = await inTransaction(db, async (client) => {
    await client.query(`CREATE TEMP TABLE news_import ON COMMIT DROP AS
      SELECT ${names} FROM public.news WITH NO DATA`);
    const copy = client.query(copyFrom(`COPY pg_temp.news_import (${names}) FROM STDIN`));
    await pipeline(recordRows(lines, "public.news"), copy);
    const result = await client.query(`INSERT INTO public.news (${insertNames})
      SELECT ${insertNames} FROM pg_temp.news_import
      ON CONFLICT DO NOTHING`);
    return { copied: copy.rowCount, inserted: result.rowCount };
  });
  console.log(`[rows-import] news: copied ${copied}, inserted ${inserted}`);
}

async function copyCompanies(db: Pool, columnList: string, lines: AsyncIterable<string>): Promise<void> {
  const columns = columnList.split(",").map((column) => column.trim());
  if (columns.some((column) => !/^[a-z_][a-z0-9_]*$/.test(column))) {
    throw new Error("Invalid column list in public.companies COPY header");
  }
  const names = columns.map(escapeIdentifier).join(", ");
  const insertNames = columns.filter((column) => column !== "id").map(escapeIdentifier).join(", ");
  if (!insertNames) throw new Error("No insertable columns in public.companies COPY header");
  const { copied, inserted } = await inTransaction(db, async (client) => {
    await client.query(`CREATE TEMP TABLE companies_import ON COMMIT DROP AS
      SELECT ${names} FROM public.companies WITH NO DATA`);
    const copy = client.query(copyFrom(`COPY pg_temp.companies_import (${names}) FROM STDIN`));
    await pipeline(recordRows(lines, "public.companies"), copy);
    const result = await client.query(`INSERT INTO public.companies (${insertNames})
      SELECT ${insertNames} FROM pg_temp.companies_import
      ON CONFLICT DO NOTHING`);
    return { copied: copy.rowCount, inserted: result.rowCount };
  });
  console.log(`[rows-import] companies: copied ${copied}, inserted ${inserted}`);
}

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
  const rows = lines[Symbol.asyncIterator]();
  const tableNameFromTarget = `public.${target}`;

  try {
    const columnList = await findCopyColumns(rows, tableNameFromTarget);
    if (target === "filings") {
      if (columnList === undefined) throw new Error("No COPY block for public.filings in clean_backup.sql");
      await copyFilings(db, columnList, rows);
      return;
    } else if (target === 'news') {
      if (columnList === undefined) throw new Error("No COPY block for public.news in clean_backup.sql");
      await copyNews(db, columnList, rows);
      return;
    } else if (target === 'companies') {
      if (columnList === undefined) throw new Error("No COPY block for public.companies in clean_backup.sql");
      await copyCompanies(db, columnList, rows);
      return;
    }
    if (columnList === undefined) return;

    const columnCount = columnList.split(",").length;
    let rowNumber = 0;
    for await (const line of rows) {
      if (line === "\\.") return;
      rowNumber++;
      const fields = line.split("\t");
      if (fields.length !== columnCount) {
        throw new Error(`Malformed COPY row ${rowNumber} in ${tableNameFromTarget}`);
      }
      if (!process.stdout.write(`${line}\n`)) await once(process.stdout, "drain");
      await inTransaction(db, async (client) => {
        const values = fields.map(v => v === "\\N" ? 'NULL' : `'${v.replace(/'/g, "''")}'`);
        // let q: string;
        const q = `INSERT INTO public.companies VALUES (${values.join(", ")}) ON CONFLICT ON CONSTRAINT companies_pkey DO NOTHING`;
        // if (target === "companies") {
        // }
        //  else {
        //   const [, source, accession, exhibit, cik, ticker, company_name, title, body_text, url, published_at, ingested_at, matched_at, source_item_id] = values;
        //   q = `INSERT INTO public.news (source, accession, exhibit, cik, ticker, company_name, title, body_text, url, published_at, ingested_at, matched_at, source_item_id) VALUES (${source}, ${accession}, ${exhibit}, ${cik}, ${ticker}, ${company_name}, ${title}, ${body_text}, ${url}, ${published_at}, ${ingested_at}, ${matched_at}, ${source_item_id}) ON CONFLICT DO NOTHING`;
        // }
        console.log(q);
        await client.query(q);
      });
    }
  } finally {
    lines.close();
    input.destroy();
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error("[rows-import] import failed:", error instanceof Error ? error.message : error);
  if (error instanceof DatabaseError && error.code === "23503" && error.detail) {
    console.error("[rows-import]", error.detail);
  }
  process.exitCode = 1;
});
