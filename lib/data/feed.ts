/**
 * The news feed: SEC filings and press releases as one list, newest first. Pages and APIs read this;
 * nothing here ever calls the SEC or any other outside service (plan §3: pages read the database only).
 *
 * A feed item is either a filing ("f:<accession>") or a press release from a newswire or other
 * source ("n:<id>"). A press release that a company attached to a filing is not a separate item:
 * it gives that filing its headline.
 */
import type { Pool, PoolClient, Client } from "pg";
import { CATEGORIES, formLabel, plainHeadline, PRESS_LABEL, type Category } from "../plain";

type Db = Pool | PoolClient | Client;

export type FeedSummary = {
  /** 'ai' = written by Claude (must be labelled as AI-generated); 'rule' = built from the filing's own data. */
  kind: "ai" | "rule";
  oneSentence: string;
  bullets: string[];
};

export type FeedItem = {
  /** "f:0000320193-26-000018" or "n:123" */
  id: string;
  kind: "filing" | "release";
  cik: number | null;
  ticker: string | null;
  company: string;
  category: Category;
  /** "Quarterly report", "Company news", "Insider trade", "Press release"... */
  typeLabel: string;
  /** The official form code, for use in brackets only. Null for press releases. */
  formCode: string | null;
  /** The numbered sections of a "Company news" filing, e.g. ["2.02"]. Empty for everything else. */
  items: string[];
  /** "SEC.gov", "PR Newswire"... */
  sourceName: string;
  headline: string;
  /** ISO time the SEC accepted the filing, or the release was published. */
  publishedAt: string;
  /** This site's page for the item. */
  path: string;
  /** The original document on the source's own site. */
  originalUrl: string;
  summary: FeedSummary | null;
  /**
   * The opening of the original text, for a release that has no summary yet and whose source lets us keep its
   * text. Only getFeed with `excerpts` fills it; null everywhere else.
   */
  excerpt: string | null;
  /** False when the source does not let us summarize its text: show the headline and the link only. */
  canSummarize: boolean;
  /** This item's exact place in the feed. Pass it as `before` or `after` to page from here. */
  cursor: string;
};

export type FeedQuery = {
  /** One kind of news, or everything. */
  category?: Category;
  /** One company (the stock page). */
  cik?: number;
  /** Several companies ("My stocks only"). An empty list matches nothing. */
  ciks?: number[];
  /** Free text: a ticker, part of a company name, or part of a headline. */
  text?: string;
  /** Only items older than this page (pass the previous page's `next`). */
  before?: string;
  /** Only items newer than this one (the "3 new posts" check: pass the first item's cursor). */
  after?: string;
  limit?: number;
  /** Also read each item's `excerpt` (the live list shows it). One more query, by id. */
  excerpts?: boolean;
};

export type FeedPage = { items: FeedItem[]; /** Pass as `before` for the next page; null when there is no more. */ next: string | null };
export type FeedResult = FeedPage & {
  latestCursor: string | null;
  /** More items remain in the requested direction. */
  hasMore: boolean;
};

type Row = {
  kind: "f" | "n";
  ref: string;
  at: string;
  /** The same time as text, to the microsecond: paging by a rounded time would skip items posted in the same millisecond. */
  at_exact: string;
  cik: string | null;
  ticker: string | null;
  company: string | null;
  listed: boolean;
  form: string | null;
  items: string[] | null;
  category: string;
  release_title: string | null;
  original_url: string;
  source_key: string;
  source_name: string;
  can_summarize: boolean;
  s_kind: "ai" | "rule" | null;
  s_headline: string | null;
  s_one: string | null;
  s_bullets: string[] | null;
};

/** A position in the feed: "<time to the microsecond>|<kind>|<ref>". */
export const cursorOf = (it: Pick<FeedItem, "cursor">) => it.cursor;

function parseCursor(cursor: string | undefined): { at: string; key: string; excluded: string[] } | null {
  if (!cursor) return null;
  const [position, exclusions, ...extra] = cursor.split("~");
  if (extra.length) return null;
  const excluded = exclusions ? exclusions.split(",") : [];
  if (excluded.length > 100 || excluded.some((id) => !/^(?:f:\d{10}-\d{2}-\d{6}|n:\d{1,18})$/.test(id))) return null;
  const [at, kind, ...rest] = position.split("|");
  const ref = rest.join("|");
  if (!at || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(at) || (kind !== "f" && kind !== "n") || !ref) return null;
  return { at, key: `${kind}:${ref}`, excluded };
}

export function toFeedItem(r: Row): FeedItem {
  const category = (CATEGORIES as readonly string[]).includes(r.category) ? (r.category as Category) : "news";
  const filing = r.kind === "f";
  const form = r.form ?? "";
  const fallback = filing ? r.release_title?.trim() || plainHeadline({ form, items: r.items }, { listed: r.listed }) : r.release_title ?? "";
  const oneSentence = r.s_one?.trim() || r.s_headline;
  const summary: FeedSummary | null =
    r.s_kind && oneSentence
      ? { kind: r.s_kind, oneSentence, bullets: r.s_bullets ?? [] }
      : null;
  return {
    id: `${r.kind}:${r.ref}`,
    kind: filing ? "filing" : "release",
    cik: r.cik === null ? null : Number(r.cik),
    ticker: r.ticker,
    company: r.company ?? "",
    category,
    typeLabel: filing ? formLabel(form, { listed: r.listed }) ?? "SEC filing" : r.source_key === "benzinga" ? "News" : PRESS_LABEL,
    formCode: filing ? form : null,
    items: r.items ?? [],
    sourceName: r.source_name,
    headline: r.s_kind === "rule" ? r.s_headline?.trim() || fallback : fallback,
    publishedAt: new Date(r.at).toISOString(),
    path: filing ? `/filing/${r.ref}` : `/release/${r.ref}`,
    originalUrl: r.original_url,
    summary,
    excerpt: null,
    canSummarize: r.can_summarize,
    cursor: `${r.at_exact}|${r.kind}|${r.ref}`,
  };
}

/** How much of the original text a feed row carries: a few lines under an opened headline. */
export const EXCERPT_CHARS = 600;

/** The opening of a text, cut at the end of a word and marked with "…" when there is more. */
export function excerptOf(text: string | null | undefined): string | null {
  // Only the start is trimmed before measuring: a cut that lands on a space is still a cut.
  const opening = text?.trimStart() ?? "";
  if (opening.length <= EXCERPT_CHARS) return opening.trimEnd() || null;
  return `${opening.slice(0, EXCERPT_CHARS).replace(/\s+\S*$/, "")}…`;
}

/** Fills `excerpt` for the releases in a page that have no summary, where the source lets us keep its text. */
async function withExcerpts(db: Db, items: FeedItem[]): Promise<FeedItem[]> {
  const ids = items.filter((item) => item.kind === "release" && !item.summary).map((item) => item.id.slice(2));
  if (!ids.length) return items;
  try {
    const { rows } = await db.query<{ id: string; opening: string }>(
      `select n.id::text as id, left(n.body_text, $2) as opening
         from public.news n join public.news_sources src on src.key = n.source
        where n.id = any($1::bigint[]) and src.can_store_body and n.body_text is not null`,
      [ids, EXCERPT_CHARS + 1],
    );
    const openings = new Map(rows.map((row) => [`n:${row.id}`, excerptOf(row.opening)]));
    return items.map((item) => openings.has(item.id) ? { ...item, excerpt: openings.get(item.id) ?? null } : item);
  } catch (error) {
    // The list is still worth showing without the openings.
    console.error("[feed] could not read the original text", (error as Error).message);
    return items;
  }
}

const EXACT = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const FILING_COLS = `'f' as kind, f.accession as ref, f.accepted_at as at, ${EXACT("f.accepted_at")} as at_exact, f.cik::text as cik, c.ticker, c.name as company,
  (c.exchange is not null) as listed, f.form, f.items, f.category, f.title as release_title, f.primary_url as original_url,
  'sec' as source_key, 'SEC.gov' as source_name, true as can_summarize, s.kind as s_kind, s.headline as s_headline, s.one_sentence as s_one, s.bullets as s_bullets`;
const RELEASE_COLS = `'n' as kind, n.id::text as ref, n.published_at as at, ${EXACT("n.published_at")} as at_exact, c.cik::text as cik, c.ticker, c.name as company,
  (c.exchange is not null) as listed, null::text as form, null::text[] as items, 'press' as category, n.title as release_title,
  n.url as original_url, src.key as source_key, src.name as source_name, src.can_summarize, s.kind as s_kind, s.headline as s_headline, s.one_sentence as s_one,
  s.bullets as s_bullets`;

/**
 * The unfiltered first page favors different companies and sources from the past day.
 * When multiple companies have recent news, show at most two items per company on that page.
 * Later pages continue chronologically, excluding items already shown on the first page.
 */
export async function getFeed(db: Db, q: FeedQuery = {}): Promise<FeedResult> {
  const limit = Math.min(Math.max(q.limit ?? 30, 1), 100);
  const params: unknown[] = [];
  const p = (v: unknown) => `$${params.push(v)}`;
  const fWhere: string[] = ["f.category is not null"];
  const nWhere: string[] = ["n.source <> 'sec'"];
  let releaseCompany = "n.cik";
  let filings = true;
  let releases = true;

  if (q.category === "press") filings = false;
  else if (q.category) {
    releases = false;
    fWhere.push(`f.category = ${p(q.category)}`);
  }
  if (q.cik !== undefined) {
    const x = p(q.cik);
    releaseCompany = `${x}::bigint`;
    fWhere.push(`f.cik = ${x}`);
    nWhere.push(`(n.cik = ${x} or exists (select 1 from public.news_companies nc where nc.news_id = n.id and nc.cik = ${x}))`);
  }
  if (q.ciks !== undefined) {
    const x = p(q.ciks);
    if (q.cik === undefined) {
      releaseCompany = `coalesce((select nc.cik from public.news_companies nc where nc.news_id = n.id
        and nc.cik = any(${x}::bigint[]) order by (nc.cik = n.cik) desc, nc.cik limit 1), n.cik)`;
    }
    fWhere.push(`f.cik = any(${x}::bigint[])`);
    nWhere.push(`(n.cik = any(${x}::bigint[]) or exists (select 1 from public.news_companies nc where nc.news_id = n.id and nc.cik = any(${x}::bigint[])))`);
  }
  const text = q.text?.trim();
  if (text) {
    const like = p(`%${text.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
    const exact = p(text.replace(/^\$/, "").toUpperCase());
    fWhere.push(`(c.ticker = ${exact} or c.name ilike ${like} or f.title ilike ${like} or s.headline ilike ${like})`);
    nWhere.push(`(c.ticker = ${exact} or c.name ilike ${like} or n.title ilike ${like}
      or exists (select 1 from public.news_companies nc join public.companies linked on linked.cik = nc.cik
                  where nc.news_id = n.id and (linked.name ilike ${like}
                    or exists (select 1 from public.company_tickers ct where ct.cik = nc.cik and ct.ticker = ${exact}))))`);
  }
  const before = parseCursor(q.before);
  const after = parseCursor(q.after);
  if (before) {
    const at = p(before.at);
    const key = p(before.key);
    // The range test lets the index do the work; the pair test is the exact position (and must be applied before
    // each half is cut to the page size, or the item the cursor names would use up one of the places).
    fWhere.push(`f.accepted_at <= ${at}::timestamptz and (f.accepted_at, 'f:' || f.accession) < (${at}::timestamptz, ${key})`);
    nWhere.push(`n.published_at <= ${at}::timestamptz and (n.published_at, 'n:' || n.id::text) < (${at}::timestamptz, ${key})`);
    if (before.excluded.length) {
      const excluded = p(before.excluded);
      fWhere.push(`('f:' || f.accession) <> all(${excluded}::text[])`);
      nWhere.push(`('n:' || n.id::text) <> all(${excluded}::text[])`);
    }
  }
  if (after) {
    const at = p(after.at);
    const key = p(after.key);
    fWhere.push(`f.accepted_at >= ${at}::timestamptz and (f.accepted_at, 'f:' || f.accession) > (${at}::timestamptz, ${key})`);
    nWhere.push(`n.published_at >= ${at}::timestamptz and (n.published_at, 'n:' || n.id::text) > (${at}::timestamptz, ${key})`);
  }
  const n = p(limit + 1);
  // "Newer than" pages are read oldest-first so none are skipped, then shown newest-first.
  const dir = after && !before ? "asc" : "desc";
  const halves: string[] = [];
  if (filings) {
    halves.push(`(select ${FILING_COLS}
        from public.filings f join public.companies c on c.cik = f.cik left join public.summaries s on s.accession = f.accession
       where ${fWhere.join(" and ")} order by f.accepted_at ${dir}, f.accession ${dir} limit ${n})`);
  }
  if (releases) {
    halves.push(`(select ${RELEASE_COLS}
        from public.news n join public.news_sources src on src.key = n.source join public.companies c on c.cik = ${releaseCompany}
        left join public.summaries s on s.news_id = n.id
       where ${nWhere.join(" and ")} order by n.published_at ${dir}, n.id::text ${dir} limit ${n})`);
  }
  if (!halves.length) return { items: [], next: null, latestCursor: null, hasMore: false };
  const diversify = !q.before && !q.after && !q.category && q.cik === undefined && q.ciks === undefined && !text;
  const candidates: string[] = [];
  if (diversify && filings) {
    candidates.push(`(select ${FILING_COLS}
      from public.filings f join public.companies c on c.cik = f.cik left join public.summaries s on s.accession = f.accession
      where ${fWhere.join(" and ")} and f.accepted_at >= now() - interval '24 hours')`);
  }
  if (diversify && releases) {
    candidates.push(`(select ${RELEASE_COLS}
      from public.news n join public.news_sources src on src.key = n.source join public.companies c on c.cik = ${releaseCompany}
      left join public.summaries s on s.news_id = n.id
      where ${nWhere.join(" and ")} and n.published_at >= now() - interval '24 hours')`);
  }
  const { rows } = await db.query<Row & { promoted: boolean }>(
    `with base as (
      select x.* from (${halves.join(" union all ")}) x
      order by x.at ${dir}, (x.kind || ':' || x.ref) ${dir} limit ${n}
    )
    select base.*, false as promoted from base
    ${candidates.length ? `union all
      (with company_sources as (
        select x.*, row_number() over (
          partition by x.cik, x.source_key order by x.at desc, (x.kind || ':' || x.ref) desc
        ) as company_source_rank
        from (${candidates.join(" union all ")}) x
      ), candidates as (
        select company_sources.*, row_number() over (
          partition by cik order by company_source_rank, at desc, (kind || ':' || ref) desc
        ) as company_rank
        from company_sources
      ), ranked as (
        select candidates.*, row_number() over (
          partition by source_key order by (company_rank > 2), at desc, (kind || ':' || ref) desc
        ) as source_rank
        from candidates
      )
      select ranked.kind, ranked.ref, ranked.at, ranked.at_exact, ranked.cik, ranked.ticker, ranked.company,
        ranked.listed, ranked.form, ranked.items, ranked.category, ranked.release_title, ranked.original_url,
        ranked.source_key, ranked.source_name, ranked.can_summarize, ranked.s_kind, ranked.s_headline,
        ranked.s_one, ranked.s_bullets, true as promoted
      from ranked
      where (company_rank <= 2 or (select count(distinct cik) from candidates) = 1)
        and (ranked.kind, ranked.ref) <> (select kind, ref from base order by at desc, (kind || ':' || ref) desc limit 1)
      order by source_rank, at desc, (kind || ':' || ref) desc
      limit ${p(limit - 1)})` : ""}`,
    params,
  );
  const newestFirst = (a: FeedItem, b: FeedItem) => a.cursor === b.cursor ? 0 : a.cursor > b.cursor ? -1 : 1;
  const base = rows.filter((row) => !row.promoted).map(toFeedItem)
    .sort((a, b) => dir === "asc" ? newestFirst(b, a) : newestFirst(a, b));
  const promoted = rows.filter((row) => row.promoted).map(toFeedItem).sort(newestFirst);
  const selected = new Map<string, FeedItem>();
  for (const item of [...base.slice(0, 1), ...promoted, ...(!diversify || !promoted.length ? base : [])]) {
    if (selected.size === limit) break;
    selected.set(item.id, item);
  }
  const chosen = [...selected.values()].sort(newestFirst);
  const items = q.excerpts ? await withExcerpts(db, chosen) : chosen;
  const firstOmitted = base.findIndex((item) => !selected.has(item.id));
  const more = firstOmitted !== -1;
  // The first missing chronological item, not the oldest promoted item, determines the next page.
  const boundary = more ? base[firstOmitted - 1] : undefined;
  const excluded = before?.excluded ?? items.filter((item) => boundary && item.cursor < boundary.cursor).map((item) => item.id);
  return {
    items,
    next: more && dir === "desc" && boundary
      ? `${cursorOf(boundary)}${excluded.length ? `~${excluded.join(",")}` : ""}` : null,
    latestCursor: items[0]?.cursor ?? null,
    hasMore: more,
  };
}

/** One item by its id ("f:<accession>" or "n:<id>"), or null. */
export async function getFeedItem(db: Db, id: string, companyCik?: number): Promise<FeedItem | null> {
  const [kind, ...rest] = id.split(":");
  const ref = rest.join(":");
  if (kind === "f" && /^\d{10}-\d{2}-\d{6}$/.test(ref)) {
    const { rows } = await db.query<Row>(
      `select ${FILING_COLS}
         from public.filings f join public.companies c on c.cik = f.cik left join public.summaries s on s.accession = f.accession
        where f.accession = $1`,
      [ref],
    );
    // A filing the site does not classify can still be opened directly (old links): treat it as company news.
    return rows[0] ? toFeedItem({ ...rows[0], category: rows[0].category ?? "news" }) : null;
  }
  if (kind === "n" && /^\d{1,18}$/.test(ref)) {
    const { rows } = await db.query<Row>(
      `select ${RELEASE_COLS}
         from public.news n join public.news_sources src on src.key = n.source left join public.companies c on c.cik =
           case when $2::bigint is not null and (n.cik = $2 or exists
             (select 1 from public.news_companies nc where nc.news_id = n.id and nc.cik = $2)) then $2 else n.cik end
         left join public.summaries s on s.news_id = n.id
        where n.id = $1 and n.source <> 'sec'`,
      [ref, companyCik ?? null],
    );
    return rows[0] ? toFeedItem({ ...rows[0], company: rows[0].company ?? "" }) : null;
  }
  return null;
}

/** How many items each filter holds since a point in time (the counts on the filter buttons). */
export async function feedCounts(db: Db, since: Date, cik?: number): Promise<Record<Category | "all", number>> {
  const params: unknown[] = [since.toISOString()];
  const only = cik === undefined ? "" : ` and cik = $${params.push(cik)}`;
  const newsOnly = cik === undefined ? "" : ` and (n.cik = $2 or exists (select 1 from public.news_companies nc where nc.news_id = n.id and nc.cik = $2))`;
  const { rows } = await db.query<{ category: string; n: string }>(
    `select category, count(*) as n from public.filings where accepted_at >= $1 and category is not null${only} group by category
     union all
     select 'press', count(*) from public.news n where n.published_at >= $1 and n.source <> 'sec' and n.cik is not null${newsOnly}`,
    params,
  );
  const out = { all: 0, press: 0, earnings: 0, news: 0, insider: 0, ipo: 0, proxy: 0 } as Record<Category | "all", number>;
  for (const r of rows) {
    if ((CATEGORIES as readonly string[]).includes(r.category)) out[r.category as Category] += Number(r.n);
    out.all += Number(r.n);
  }
  return out;
}

/**
 * The original text of an item, where we are allowed to keep it: a press release a company attached
 * to its filing (public domain), or a release from a source whose terms allow storing the text.
 * Null otherwise: the page then links to the original and shows no text of its own.
 */
export async function getOriginalText(db: Db, id: string): Promise<{ text: string; exhibitUrl: string | null } | null> {
  const [kind, ...rest] = id.split(":");
  const ref = rest.join(":");
  const { rows } =
    kind === "f"
      ? await db.query<{ body_text: string | null; url: string }>(
          `select body_text, url from public.news where accession = $1 and source = 'sec' and body_text is not null order by exhibit limit 1`, [ref])
      : await db.query<{ body_text: string | null; url: string }>(
          `select n.body_text, n.url from public.news n join public.news_sources s on s.key = n.source
            where n.id = $1 and s.can_store_body and n.body_text is not null`, [/^\d{1,18}$/.test(ref) ? ref : "0"]);
  const text = rows[0]?.body_text?.trim();
  return text ? { text, exhibitUrl: kind === "f" ? rows[0].url : null } : null;
}
