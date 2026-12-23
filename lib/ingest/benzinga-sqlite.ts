import { isBuiltin } from "node:module";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { normalizeTicker } from "../sec/companies";
import { storeBenzingaNews, type BenzingaItem } from "./benzinga";

const BATCH_SIZE = 100;
const linkedTickers = z.array(z.string());
const newsRow = z.object({
  id: z.number().int(),
  title: z.string().trim().min(1),
  url: z.string().regex(/^https:\/\/\S+$/),
  published_at: z.iso.datetime(),
  ticker: z.string().nullable(),
  linked_tickers: z.string(),
  source_item_id: z.string().nullable(),
  article_id: z.string().nullable(),
  body_text: z.string().nullable(),
});

type Db = Parameters<typeof storeBenzingaNews>[0];
type ImportResult = { read: number; inserted: number };

export async function importBenzingaSqlite(
  db: Db,
  path: string,
  signal?: AbortSignal,
): Promise<ImportResult> {
  if (!isBuiltin("node:sqlite")) throw new Error("The SQLite import requires Node.js 22.13 or newer");
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(resolve(path), { readOnly: true });
  try {
    // Page over news IDs before joining: one legacy news row can have multiple Benzinga IDs.
    const batch = sqlite.prepare(`
      with page as (
        select id, title, url, published_at, cik, ticker, body_text, source_item_id
        from news where source = 'benzinga' and id > ? order by id limit ?
      )
      select n.id, n.title, n.url, strftime('%Y-%m-%dT%H:%M:%fZ', n.published_at) as published_at,
             n.ticker, n.body_text, n.source_item_id, coalesce(a.article_id, n.source_item_id) as article_id,
             (select json_group_array(ct.ticker) from company_tickers ct
              where ct.cik in (select n.cik union select nc.cik from news_companies nc where nc.news_id = n.id)
             ) as linked_tickers
      from page n left join benzinga_articles a on a.news_id = n.id
      order by n.id, a.article_id
    `);
    let afterId = 0;
    let read = 0;
    let inserted = 0;
    while (!signal?.aborted) {
      const rows = batch.all(afterId, BATCH_SIZE);
      if (!rows.length) break;

      const items = rows.map((row): BenzingaItem => {
        const parsed = newsRow.safeParse(row);
        if (!parsed.success) {
          const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
          throw new Error(`Invalid SQLite Benzinga news row ${row.id}: ${fields}`);
        }
        const news = parsed.data;
        if (news.id !== afterId) {
          read++;
          afterId = news.id;
        }
        const related = linkedTickers.parse(JSON.parse(news.linked_tickers));
        const tickers = [...new Set([news.ticker, ...related].map(normalizeTicker).filter((ticker) => ticker !== null))];
        return {
          title: news.title,
          url: news.url,
          publishedAt: news.published_at,
          ticker: tickers[0] ?? "",
          tickers,
          usListed: true,
          company: null,
          sourceItemId: news.source_item_id,
          articleId: news.article_id,
          description: news.body_text ?? "",
        };
      });

      const result = await storeBenzingaNews(db, items);
      if (!result.sources) throw new Error("The Benzinga source must be enabled in the destination database");
      inserted += result.newItems.length;
    }
    return { read, inserted };
  } finally {
    sqlite.close();
  }
}

export async function* runBenzingaSqlite(
  db: Db,
  path: string,
  signal: AbortSignal,
  intervalMs?: number,
): AsyncGenerator<ImportResult> {
  while (!signal.aborted) {
    yield await importBenzingaSqlite(db, path, signal);
    if (intervalMs === undefined || signal.aborted) return;
    try {
      await sleep(intervalMs, undefined, { signal });
    } catch (error) {
      if (signal.aborted && error instanceof Error && error.name === "AbortError") return;
      throw error;
    }
  }
}
