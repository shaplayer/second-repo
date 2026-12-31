"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FeedItem } from "@/lib/data/feed";
import { groupInsiderTrades, insiderGroupText } from "@/lib/feed-groups";
import { feedKey, feedOptions, liveFeedKey, liveFeedOptions, mergeFeedItems, prependFeed, refreshDiversifiedFeed, resetPersonalizedFeedCaches, summaryKey, summaryOptions, type FeedData, type FeedFilters, type LiveFeed, type SummaryView } from "@/lib/feed-query";
import { CATEGORY_LABEL, type Category } from "@/lib/plain";
import { TypeBadge } from "@/components/ui/Badges";
import { BellIcon, PauseIcon, PlayIcon } from "@/components/ui/Icons";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { TimeAgo } from "@/components/ui/TimeAgo";
import { clockET } from "@/lib/time";
import { SignupForm } from "@/components/signup/SignupForm";
import { trackEvent } from "@/lib/analytics/client";
import { decodeEntities } from "@/lib/sec/text";
import { SharePopup } from "@/components/feed/SharePopup";

type Counts = Partial<Record<Category | "all", number>>;

export type FeedListProps = {
  initial: FeedItem[];
  /** Cursor for older posts, or null when there are none. */
  next: string | null;
  initialAvailable?: boolean;
  pageSize?: number;
  /** Keeps personalized query caches separate between accounts. */
  accountScope?: string | null;
  /** Fixed parts of the query: one company (the stock page). */
  cik?: number;
  /** Show the filter buttons, with these counts (posts in the last 24 hours). */
  counts?: Counts;
  /** Which filters to offer. */
  filters?: Category[];
  /** Check for new posts every few seconds. */
  live?: boolean;
  /** Signed in: "Alert me" works in one click and "My stocks only" is offered. */
  signedIn?: boolean;
  /** Companies this person already gets alerts for. */
  following?: number[];
  /** Hide the ticker column (the stock page: every row is the same company). */
  hideTicker?: boolean;
  title?: string;
  /** A link under the list, e.g. "See all live news". */
  moreHref?: string;
  moreLabel?: string;
  emptyText?: string;
  /** Offer "Load earlier posts" instead of a link away. */
  paged?: boolean;
  textFilter?: boolean;
  /** Show at most this many rows (a burst of insider trades from one company counts as one row). */
  rows?: number;
};

const tickerOf = (it: FeedItem) => (it.ticker ? `$${it.ticker}` : it.company);
const stockHref = (it: FeedItem) => (it.ticker ? `/stock/${encodeURIComponent(it.ticker)}` : it.cik ? `/stock/CIK${it.cik}` : null);

/** The AI summary (or the wait for it) that opens under a headline, in place. */
/** `indent` lines the panel up under the headline when the row has a ticker column in front of it. */
function SummaryPanel({ item, headline, view, indent = false, retry }: { item: FeedItem; headline: string; view: SummaryView | undefined; indent?: boolean; retry?: () => void }) {
  const stock = stockHref(item);
  const summaryVersion = view?.status === "ready" ? JSON.stringify(view.summary) : view?.status;
  const links = (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 pt-1">
      <SharePopup item={item} headline={headline} summaryVersion={summaryVersion} />
      {stock && <Link href={stock} className="text-sm font-bold no-underline">{tickerOf(item)} stock page</Link>}
      <Link href={item.path} className="text-sm font-bold no-underline">Open full page</Link>
      {view?.status === "ready" && view.summary.kind === "ai" && <span className="fine">AI-generated. Can contain mistakes.</span>}
    </div>
  );
  // While the summary is being written, the original leads: there is something to read straight away.
  if (item.excerpt && item.canSummarize && view?.status !== "ready" && view?.status !== "unavailable") {
    return (
      <div className={`mt-3 flex flex-col gap-3 ${indent ? "md:ml-[110px]" : ""}`}>
        <div role="status" className="flex items-center gap-2 text-sm text-ink-2">
          <LoadingSpinner className="h-4 w-4 flex-none animate-spin text-brand" />
          Writing the plain-English summary. It usually takes under a minute.
        </div>
        <div className="card flex flex-col gap-2 rounded-[20px] px-5 py-[18px]" role="region" aria-label="Original">
          <span className="eyebrow">Original from {item.sourceName}</span>
          <p className="m-0 line-clamp-7 whitespace-pre-line text-base leading-[1.6] text-ink">{item.excerpt}</p>
        </div>
        {links}
      </div>
    );
  }
  return (
    <div className={`card-mint mt-3 flex flex-col gap-2.5 rounded-[20px] px-5 py-[18px] ${indent ? "md:ml-[110px]" : ""}`} role="region" aria-label="Summary">
      {view?.status === "ready" ? (
        <>
          <span className="text-lg font-bold leading-[1.45]">{view.summary.oneSentence}</span>
          {view.summary.bullets.length > 0 && (
            <>
              <span className="eyebrow pt-1">What it says</span>
              <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-normal text-ink-2">
                {view.summary.bullets.map((b, i) => <li key={i}>{b}</li>)}
              </ul>
            </>
          )}
        </>
      ) : view?.status === "unavailable" ? (
        <p className="m-0 text-[15px] leading-normal text-ink-2">{view.reason}</p>
      ) : (
        <div role="status" className="flex items-start gap-2">
          <LoadingSpinner className="mt-1 h-4 w-4 flex-none animate-spin text-brand" />
          <div>
            <span className="text-base font-bold">Summary not ready yet</span>
            <p className="m-0 mt-1 text-[15px] leading-normal text-ink-2">Writing the plain-English summary. It usually takes under a minute.</p>
          </div>
        </div>
      )}
      {retry && <button type="button" onClick={retry} className="btn btn-soft self-start">Try summary again</button>}
      {links}
    </div>
  );
}

export function FeedList(props: FeedListProps) {
  const { cik, live = true, signedIn = false, hideTicker = false, paged = false, accountScope = null, pageSize = 30 } = props;
  const client = useQueryClient();
  const [category, setCategory] = useState<Category | "all">("all");
  const [mine, setMine] = useState(false);
  const [text, setText] = useState("");
  const [debouncedText, setDebouncedText] = useState("");
  const [paused, setPaused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [following, setFollowing] = useState<Set<number>>(new Set(props.following ?? []));
  const [asking, setAsking] = useState<string | null>(null);
  const normalizedText = text.trim().slice(0, 80);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedText(normalizedText), normalizedText ? 250 : 0);
    return () => clearTimeout(timer);
  }, [normalizedText]);

  const filters = useMemo<FeedFilters>(() => ({
    cik, category, mine: signedIn && mine, text: debouncedText, limit: pageSize, accountScope,
  }), [cik, category, signedIn, mine, debouncedText, pageSize, accountScope]);
  const diversified = cik === undefined && category === "all" && !filters.mine && !debouncedText;
  const initial = category === "all" && !filters.mine && !debouncedText && props.initialAvailable !== false
    ? { items: props.initial, next: props.next } : undefined;
  const feed = useInfiniteQuery(feedOptions(filters, initial));
  const items = useMemo(() => mergeFeedItems(...(feed.data?.pages.map((page) => page.items) ?? [])), [feed.data]);
  const updates = useQuery({
    ...liveFeedOptions(client, filters),
    enabled: live && !paused && !refreshing && feed.data !== undefined && normalizedText === debouncedText,
  });
  const fresh = updates.data?.items ?? [];
  const checkedAt = updates.dataUpdatedAt ? new Date(updates.dataUpdatedAt).toISOString() : null;
  const loading = feed.isFetching || normalizedText !== debouncedText;
  const problem = feed.isError || updates.isError;
  const item = items.find((entry) => entry.id === open);
  const summary = useQuery(summaryOptions(item?.id ?? null, item?.summary
    ? { status: "ready", summary: item.summary, headline: item.headline } : undefined));
  const summaryTimedOut = summary.data?.status === "pending" && (client.getQueryState(summaryKey(item?.id ?? null))?.dataUpdateCount ?? 0) >= 40;
  const summaryView: SummaryView | undefined = summary.isError
    ? { status: "unavailable", reason: summary.error.message }
    : summaryTimedOut
      ? { status: "unavailable", reason: "The summary is taking longer than usual. The original has the full details." }
      : summary.data;

  useEffect(() => {
    client.removeQueries({
      predicate: (query) => {
        const scope = query.queryKey[1];
        return (query.queryKey[0] === "feed" || query.queryKey[0] === "feed-live" || query.queryKey[0] === "feed-refresh")
          && typeof scope === "object" && scope !== null && "accountScope" in scope && scope.accountScope !== accountScope;
      },
    });
    setFollowing(new Set(props.following ?? []));
  }, [client, accountScope, props.following]);

  useEffect(() => {
    if (!live || paused) void client.cancelQueries({ queryKey: liveFeedKey(filters), exact: true });
  }, [client, filters, live, paused]);

  useEffect(() => {
    const view = summary.data;
    if (!open || view?.status !== "ready") return;
    client.setQueriesData<FeedData>({ queryKey: ["feed"] }, (data) => data && ({
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.map((entry) => entry.id === open ? { ...entry, summary: view.summary, headline: view.headline } : entry),
      })),
    }));
  }, [client, open, summary.data]);

  async function showFresh() {
    setRefreshError(false);
    setRefreshing(true);
    await Promise.all([
      client.cancelQueries({ queryKey: feedKey(filters), exact: true }),
      client.cancelQueries({ queryKey: liveFeedKey(filters), exact: true }),
    ]);
    const pending = client.getQueryData<LiveFeed>(liveFeedKey(filters));
    try {
      if (!pending?.items.length) return;
      if (diversified) {
        await refreshDiversifiedFeed(client, filters);
      } else {
        client.setQueryData<FeedData>(feedKey(filters), (data) => data && prependFeed(data, pending));
        client.setQueryData<LiveFeed>(liveFeedKey(filters), { ...pending, items: [] });
      }
    } catch (error) {
      console.error("[feed] could not refresh the latest posts", error);
      setRefreshError(true);
    } finally {
      setRefreshing(false);
    }
  }

  function retryFeed() {
    if (feed.isFetchNextPageError) void feed.fetchNextPage();
    else if (feed.isError) void feed.refetch();
    else void updates.refetch();
  }

  async function follow(item: FeedItem) {
    if (!item.cik) return;
    if (!signedIn) {
      setAsking(asking === item.id ? null : item.id);
      return;
    }
    setFollowing((f) => new Set(f).add(item.cik!));
    const res = await fetch("/api/follow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cik: item.cik, alerts: true, source: "feed" }) });
    if (!res.ok) setFollowing((f) => { const n = new Set(f); n.delete(item.cik!); return n; });
    else await resetPersonalizedFeedCaches(client);
  }

  const offeredFilters = props.filters ?? [];
  const filterBtn = (key: Category | "all", label: string) => {
    const on = category === key;
    const count = props.counts?.[key];
    return (
      <button key={key} type="button" aria-pressed={on} onClick={() => {
        if (!on) trackEvent({ name: "feed_filter_changed", data: { category: key } });
        setCategory(key);
      }}
        className={`h-10 rounded-full border-0 px-3.5 text-[13px] font-bold ${on ? "bg-ink text-white" : "bg-chip text-ink-2 hover:bg-[#e3ece7]"}`}>
        {label}{count !== undefined && <span className="ml-1 font-medium opacity-70">{count}</span>}
      </button>
    );
  };

  // One post. `nested` is a post inside an opened burst of insider trades: the company and its button are on the burst's own row.
  const row = (it: FeedItem, nested: boolean) => {
    const isOpen = open === it.id;
    const stock = stockHref(it);
    const view: SummaryView | undefined = it.summary
      ? { status: "ready", summary: it.summary, headline: it.headline }
      : isOpen ? summaryView : undefined;
    const followed = it.cik !== null && following.has(it.cik);
    const displayHeadline = decodeEntities(
      view?.status === "ready" ? view.headline : it.headline
    );
    return (
      <article key={it.id} className={`border-t border-line-soft px-4 py-4 md:px-6 ${isOpen ? "bg-[#fbfdfc]" : ""}`}>
        <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2">
          {!hideTicker && !nested && (
            <div className="flex flex-none items-baseline gap-2 md:w-[92px] md:flex-col md:items-start md:gap-0.5">
              {stock ? (
                <Link href={stock} className="max-w-[160px] truncate text-lg font-extrabold text-ink no-underline hover:text-link md:max-w-[92px]">{tickerOf(it)}</Link>
              ) : (
                <span className="max-w-[160px] truncate text-base font-extrabold md:max-w-[92px]">{tickerOf(it)}</span>
              )}
              <span className="num text-xs text-muted">{clockET(it.publishedAt)}</span>
            </div>
          )}
          <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
            <span className="text-[13px] text-muted">
              <TypeBadge category={it.category} label={it.typeLabel} className="mr-1.5" />
              {it.sourceName} · <TimeAgo iso={it.publishedAt} suffix />
            </span>
            <button type="button" aria-expanded={isOpen} onClick={() => {
              if (!isOpen) trackEvent({ name: "summary_opened", data: { kind: it.kind } });
              setOpen(isOpen ? null : it.id);
            }}
              className="flex w-full items-start justify-between gap-3 border-0 bg-transparent p-0 text-left text-ink">
              <span className="text-[17px] font-extrabold leading-[1.4]">{displayHeadline}</span>
              <span aria-hidden="true" className={`flex-none text-xl leading-none text-muted transition-transform ${isOpen ? "rotate-180" : ""}`}>⌄</span>
            </button>
            {!isOpen && it.summary && it.summary.oneSentence !== it.headline && (
              <span className="text-[15px] leading-normal text-ink-2">
                {it.summary.kind === "ai" && <span className="mr-1.5 rounded border border-[#cfd8d3] px-[5px] py-px text-[11px] font-bold text-muted">AI</span>}
                {it.summary.oneSentence}
              </span>
            )}
            {!isOpen && !it.summary && it.excerpt && (
              <span className="truncate text-[15px] leading-normal text-ink-2">{it.excerpt}</span>
            )}
          </div>
          {it.cik !== null && !hideTicker && !nested && (
            followed ? (
              <span className="btn btn-soft cursor-default">Alerts on ✓</span>
            ) : (
              <button
                type="button"
                onClick={() => follow(it)}
                aria-label={`Get email alerts for ${tickerOf(it)}`}
                title={`Get email alerts for ${tickerOf(it)}`}
                aria-expanded={signedIn ? undefined : asking === it.id}
                className="btn btn-dark h-11 w-11 p-0">
                <BellIcon className="h-5 w-5 shrink-0" />
              </button>
            )
          )}
        </div>
        {asking === it.id && !signedIn && it.cik !== null && (
          <div className="card mt-3 p-4 md:ml-[110px]">
            <p className="m-0 mb-2 text-[15px] font-bold">Get {tickerOf(it)} news the moment it posts</p>
            <SignupForm cik={it.cik} ticker={it.ticker} source={`feed:${it.ticker ?? it.cik}`} button={`Alert me on ${tickerOf(it)}`} tone="light" />
          </div>
        )}
        {isOpen && <SummaryPanel key={it.id} item={it} headline={displayHeadline} view={view} indent={!hideTicker && !nested}
          retry={summary.isError || summaryTimedOut ? () => { void client.resetQueries({ queryKey: summaryKey(it.id), exact: true }); } : undefined} />}
      </article>
    );
  };

  // A burst of insider trades from one company is one row that opens. The "Insider trades" filter shows every one.
  const grouped = category === "insider" ? items.map((item) => ({ kind: "item" as const, item })) : groupInsiderTrades(items);
  const entries = props.rows ? grouped.slice(0, props.rows) : grouped;

  return (
    <div className="card-raised overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-3 pt-5 md:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          {live && <span className="live-dot" />}
          <h2 className="m-0 text-2xl font-extrabold tracking-[-0.02em]">{props.title ?? "Live now"}</h2>
          {live && (
            <span className="text-[13px] text-muted">
              {paused ? "paused" : problem ? "updates delayed" : "auto-updating"}
              {checkedAt && !paused && !problem && <> · <TimeAgo iso={checkedAt} suffix /></>}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {signedIn && cik === undefined && (
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="h-[18px] w-[18px] accent-brand" />
              My stocks only
            </label>
          )}
          {live && (
            <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Resume live updates" : "Pause live updates"} aria-pressed={paused}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-[#d7dfda] bg-white text-ink">
              {paused ? <PlayIcon className="h-4 w-4" /> : <PauseIcon className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      {props.textFilter && (
        <div className="px-4 pb-3 md:px-6">
          <label htmlFor="feed-filter" className="sr-only">Filter by ticker, company or headline</label>
          <input id="feed-filter" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter by ticker, company, or headline" className="field" autoComplete="off" />
        </div>
      )}

      {offeredFilters.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto px-4 pb-3.5 md:flex-wrap md:px-6">
          {filterBtn("all", "All")}
          {offeredFilters.map((c) => filterBtn(c, CATEGORY_LABEL[c]))}
        </div>
      )}

      {problem && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft bg-amber-bg px-4 py-3 text-sm text-amber md:px-6">
          <span>{feed.isError
            ? items.length ? "Earlier posts couldn't load. Your current posts are still here." : "The feed couldn't load. Please try again."
            : <>New posts are taking longer than usual. Showing what we had{checkedAt ? ` at ${clockET(checkedAt)}` : ""}.</>}</span>
          <button type="button" onClick={retryFeed} disabled={feed.isFetching || updates.isFetching} className="btn btn-soft">Try again</button>
        </div>
      )}
      {refreshError && (
        <p role="status" className="m-0 border-t border-line-soft bg-amber-bg px-4 py-3 text-sm text-amber">
          The latest posts couldn&apos;t load. Please try again.
        </p>
      )}

      {fresh.length > 0 && (
        <button type="button" onClick={showFresh} disabled={refreshing}
          className="h-11 w-full border-0 border-t border-line-soft bg-[#eef8f2] text-sm font-bold text-good">
          {refreshing ? "Loading latest posts…" : diversified
            ? `↑ ${fresh.length} new ${fresh.length === 1 ? "post" : "posts"}, refresh feed`
            : `↑ ${fresh.length} new ${fresh.length === 1 ? "post" : "posts"}, show ${fresh.length === 1 ? "it" : "them"}`}
        </button>
      )}

      <div aria-busy={loading}>
        {loading && items.length === 0 && (
          <p role="status" className="m-0 flex items-center justify-center gap-2 border-t border-line-soft px-6 py-7 text-[15px] text-muted">
            <LoadingSpinner className="h-4 w-4 animate-spin" /> Loading posts...
          </p>
        )}
        {entries.map((entry) => {
          if (entry.kind === "item") return row(entry.item, false);
          const firstItem = entry.items[0];
          const isOpen = openGroups.has(entry.key);
          const stock = stockHref(firstItem);
          const words = insiderGroupText(entry.items);
          const followed = firstItem.cik !== null && following.has(firstItem.cik);
          return (
            <section key={entry.key} aria-label={`${words.headline}${hideTicker ? "" : ` at ${tickerOf(firstItem)}`}`} className={`border-t border-line-soft ${isOpen ? "bg-[#fbfdfc]" : ""}`}>
              <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2 px-4 py-4 md:px-6">
                {!hideTicker && (
                  <div className="flex flex-none items-baseline gap-2 md:w-[92px] md:flex-col md:items-start md:gap-0.5">
                    {stock ? (
                      <Link href={stock} className="max-w-[160px] truncate text-lg font-extrabold text-ink no-underline hover:text-link md:max-w-[92px]">{tickerOf(firstItem)}</Link>
                    ) : (
                      <span className="max-w-[160px] truncate text-base font-extrabold md:max-w-[92px]">{tickerOf(firstItem)}</span>
                    )}
                    <span className="num text-xs text-muted">{clockET(firstItem.publishedAt)}</span>
                  </div>
                )}
                <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
                  <span className="text-[13px] text-muted">
                    <TypeBadge category="insider" label={`${entry.items.length} insider trades`} className="mr-1.5" />
                    {firstItem.sourceName} · <TimeAgo iso={firstItem.publishedAt} suffix />
                  </span>
                  <button type="button" aria-expanded={isOpen}
                    onClick={() => setOpenGroups((g) => { const n = new Set(g); if (n.has(entry.key)) n.delete(entry.key); else n.add(entry.key); return n; })}
                    className="flex w-full items-start justify-between gap-3 border-0 bg-transparent p-0 text-left text-ink">
                    <span className="text-[17px] font-extrabold leading-[1.4]">{words.headline}</span>
                    <span aria-hidden="true" className={`flex-none text-xl leading-none text-muted transition-transform ${isOpen ? "rotate-180" : ""}`}>⌄</span>
                  </button>
                  {!isOpen && <span className="text-[15px] leading-normal text-ink-2">{words.detail}</span>}
                </div>
                {firstItem.cik !== null && !hideTicker && (
                  followed ? (
                    <span className="btn btn-soft cursor-default">Alerts on ✓</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => follow(firstItem)}
                      aria-label={`Get email alerts for ${tickerOf(firstItem)}`}
                      title={`Get email alerts for ${tickerOf(firstItem)}`}
                      aria-expanded={signedIn ? undefined : asking === firstItem.id}
                      className="btn btn-dark h-11 w-11 p-0">
                      <BellIcon className="h-5 w-5 shrink-0" />
                    </button>
                  )
                )}
              </div>
              {asking === firstItem.id && !signedIn && firstItem.cik !== null && (
                <div className="card mx-4 mb-4 p-4 md:ml-[134px] md:mr-6">
                  <p className="m-0 mb-2 text-[15px] font-bold">Get {tickerOf(firstItem)} news the moment it posts</p>
                  <SignupForm cik={firstItem.cik} ticker={firstItem.ticker} source={`feed:${firstItem.ticker ?? firstItem.cik}`} button={`Alert me on ${tickerOf(firstItem)}`} tone="light" />
                </div>
              )}
              {isOpen && <div className={hideTicker ? "" : "md:pl-[110px]"}>{entry.items.map((it) => row(it, true))}</div>}
            </section>
          );
        })}
      </div>

      {items.length === 0 && !loading && !feed.isError && (
        <p className="m-0 border-t border-line-soft px-6 py-7 text-center text-[15px] text-muted">{props.emptyText ?? "Nothing in this category yet."}</p>
      )}

      {(paged ? feed.hasNextPage : props.moreHref) && (
        <div className="flex flex-wrap justify-between gap-2 border-t border-line-soft px-4 py-4 md:px-6">
          {paged ? (
            <button type="button" onClick={() => {
              if (!feed.isFetching) {
                trackEvent({ name: "feed_more_clicked" });
                void feed.fetchNextPage();
              }
            }} disabled={loading} className="btn btn-soft">{feed.isFetchingNextPage ? "Loading…" : "Load earlier posts"}</button>
          ) : (
            <Link href={props.moreHref!} className="font-extrabold no-underline">{props.moreLabel ?? "See all live news"} →</Link>
          )}
        </div>
      )}
    </div>
  );
}
