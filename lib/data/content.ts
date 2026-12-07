import type { Client, Pool, PoolClient } from "pg";

export type ContentDb = Client | Pool | PoolClient;
export type ContentPeriod = { start: string; end: string };
export type ContentSummary = {
  headline: string;
  points: { text: string; sourceIds: string[] }[];
  gaps: string[];
};
export type SocialDrafts = {
  x: { text: string; sourceIds: string[] };
  reddit: { title: string; body: string; sourceIds: string[] };
};
export type ContentArticle = {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  hasText: boolean;
  hasSummary: boolean;
};
export type ContentEvidence = ContentArticle & {
  text: string;
  textKind: "original" | "existing_summary";
  shortened: boolean;
};

// All retrieval paths share the same period and source-permission checks, including ID lookups.
const ARTICLES = `
with articles as (
  select 'n:' || n.id::text as id, n.title, n.url, src.name as source,
         n.published_at as at, n.body_text as body,
         concat_ws(E'\\n', s.headline, s.one_sentence, array_to_string(s.bullets, E'\\n')) as summary
    from public.news n
    join public.news_sources src on src.key = n.source
    left join public.summaries s on s.news_id = n.id
   where src.enabled and src.can_store_body and src.can_summarize
     and n.published_at >= $1::timestamptz and n.published_at < $2::timestamptz
  union all
  select 'f:' || f.accession, coalesce(f.title, s.headline, f.form || ' SEC filing'),
         f.primary_url, 'SEC.gov', f.accepted_at, null::text,
         concat_ws(E'\\n', s.headline, s.one_sentence, array_to_string(s.bullets, E'\\n'))
    from public.filings f
    left join public.summaries s on s.accession = f.accession
   where f.accepted_at >= $1::timestamptz and f.accepted_at < $2::timestamptz
     and exists (select 1 from public.news_sources src where src.key = 'sec'
       and src.enabled and src.can_store_body and src.can_summarize)
)`;
const METADATA = `id, title, url, source, to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "publishedAt",
  coalesce(btrim(body) <> '', false) as "hasText", btrim(summary) <> '' as "hasSummary"`;

export async function searchContentArticles(db: ContentDb, period: ContentPeriod, offset: number) {
  const { rows } = await db.query<ContentArticle>(
    `${ARTICLES} select ${METADATA} from articles order by at desc, id desc limit 21 offset $3`,
    [period.start, period.end, offset],
  );
  return { articles: rows.slice(0, 20), nextOffset: rows.length > 20 ? offset + 20 : null };
}

export async function readContentArticles(
  db: ContentDb, period: ContentPeriod, ids: string[], textKind: ContentEvidence["textKind"],
): Promise<ContentEvidence[]> {
  const column = textKind === "original" ? "body" : "summary";
  const { rows } = await db.query<ContentArticle & { text: string; shortened: boolean }>(
    `${ARTICLES} select ${METADATA}, left(${column}, 8000) as text,
       length(${column}) > 8000 as shortened
       from articles where id = any($3::text[]) and btrim(${column}) <> '' order by at desc, id desc`,
    [period.start, period.end, ids],
  );
  return rows.map((row) => ({ ...row, textKind }));
}
