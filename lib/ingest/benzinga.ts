/**
 * Benzinga News API adapter. The token is sent only in the API request and never included in logs.
 */
import { inTransaction } from "../alerts/subscriptions";
import type { PressItem } from "./rss";
import type { Client, Pool, PoolClient } from "pg";

type Db = Pool | PoolClient | Client;

export const BENZINGA_API_URL = "https://api.benzinga.com/api/v2/news";
export const BENZINGA_PAGE_SIZE = 20;
const refusedUntil = new Map<string, number>();
/** Clears the in-memory refusal backoff between tests. */
export const resetBenzingaBackoff = () => refusedUntil.clear();

export type BenzingaOptions = {
  fetch?: typeof fetch;
  token?: string;
  now?: () => number;
};

export type BenzingaItem = PressItem & { tickers: string[]; sourceItemId: string | null; articleId: string | null };

/** Both the REST poller and stream serialize their writes, including company links. */
export async function storeBenzingaNews(
  db: Db,
  items: BenzingaItem[],
): Promise<{ sources: number; newItems: number[] }> {
  return inTransaction(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('bigstocks:benzinga:ingest'))`);
    const { rows } = await c.query<{ can_store_body: boolean }>(
      `select can_store_body from public.news_sources where key = 'benzinga' and enabled for share`,
    );
    const source = rows[0];
    if (!source) return { sources: 0, newItems: [] };
    if (!items.length) return { sources: 1, newItems: [] };
    const records = items.map((item) => ({
      url: item.url, source_item_id: item.sourceItemId, article_id: item.articleId, title: item.title.slice(0, 500),
      published_at: item.publishedAt, tickers: item.tickers,
      body_text: source.can_store_body && item.description ? item.description : null,
    }));
    const { rows: inserted } = await c.query<{ id: string }>(
      `with input as (
       select * from jsonb_to_recordset($1::jsonb)
         as x(url text, source_item_id text, article_id text, title text, published_at timestamptz, tickers jsonb, body_text text)
     ), resolved as (
       select i.*, (select ct.cik from jsonb_array_elements_text(i.tickers) with ordinality t(ticker, pos)
                      join public.company_tickers ct on ct.ticker = t.ticker order by t.pos limit 1) as cik,
              i.tickers->>0 as ticker
         from input i
     ), added as (
       insert into public.news (source, source_item_id, cik, ticker, company_name, title, url, published_at, body_text)
       select 'benzinga', r.source_item_id, r.cik, r.ticker, c.name, r.title, r.url, least(r.published_at, now()), r.body_text
         from resolved r left join public.companies c on c.cik = r.cik
        where not exists (select 1 from public.benzinga_articles b where b.article_id = r.article_id)
       on conflict do nothing returning id, url, source_item_id
     ), targets as (
       select a.id, i.article_id, i.tickers from added a join input i
         on (i.source_item_id is not null and a.source_item_id = i.source_item_id)
           or (i.source_item_id is null and a.source_item_id is null and a.url = i.url)
       union
       select n.id, i.article_id, i.tickers from public.news n join input i
         on n.source = 'benzinga' and
           ((i.source_item_id is not null and n.source_item_id = i.source_item_id)
             or (i.source_item_id is null and n.source_item_id is null and n.url = i.url))
       union
       select b.news_id, i.article_id, i.tickers from public.benzinga_articles b join input i on i.article_id = b.article_id
     ), identities as (
       insert into public.benzinga_articles (article_id, news_id)
       select distinct article_id, id from targets where article_id is not null
       on conflict do nothing returning article_id
     ), associations as (
       insert into public.news_companies (news_id, cik)
       select distinct n.id, ct.cik from targets n
         cross join lateral jsonb_array_elements_text(n.tickers) t(ticker)
         join public.company_tickers ct on ct.ticker = t.ticker
       on conflict do nothing returning news_id
     )
     select id::text from added`,
      [JSON.stringify(records)],
    );
    return { sources: 1, newItems: inserted.map((r) => Number(r.id)) };
  });
}
