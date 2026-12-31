"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { FeedSummary } from "@/lib/data/feed";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { trackEvent } from "@/lib/analytics/client";

type View = { status: "ready"; summary: FeedSummary } | { status: "pending" } | { status: "unavailable"; reason: string };

export function OriginalLink({ href, kind, source, className, children }: {
  href: string; kind: "filing" | "release"; source: "sec" | "other"; className: string; children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}
      onClick={() => trackEvent({ name: "original_clicked", data: { kind, source } })}>
      {children}
    </a>
  );
}

/** The mint card that holds a summary, or the news that there is none. */
export function SummaryCard({ children }: { children: ReactNode }) {
  return <section aria-label="Summary" className="card-mint flex flex-col gap-3 px-6 py-[22px]">{children}</section>;
}

/** The body of the mint summary card. */
export function SummaryBody({ summary }: { summary: FeedSummary }) {
  return (
    <>
      <h2 className="eyebrow m-0 text-[13px]">In one sentence</h2>
      <p className="m-0 text-[21px] font-bold leading-[1.45]">{summary.oneSentence}</p>
      {summary.bullets.length > 0 && (
        <>
          <h2 className="eyebrow m-0 mt-1.5 text-[13px]">What it says</h2>
          <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-base leading-normal text-ink-2">
            {summary.bullets.map((b, i) => <li key={i}>{b}</li>)}
          </ul>
        </>
      )}
      <span className="fine">
        {summary.kind === "ai" ? "AI-generated summary. Can contain mistakes." : "Built from the filing's own numbers, without AI."}
      </span>
    </>
  );
}

/**
 * Asks for the summary of an item that has none yet, and shows it when the worker has written it.
 * `compact` is for a page that shows the original text right below: the wait is then one line, not a card.
 */
export function SummaryLoader({ id, originalUrl, sourceName, compact = false }: { id: string; originalUrl: string; sourceName: string; compact?: boolean }) {
  const [view, setView] = useState<View>({ status: "pending" });
  useEffect(() => {
    let stop = false;
    let tries = 0;
    const ask = async () => {
      if (stop) return;
      try {
        const data = await (await fetch(`/api/summary?id=${encodeURIComponent(id)}`)).json();
        if (stop) return;
        if (data.status === "ready") return setView({ status: "ready", summary: data.summary });
        if (data.status === "unavailable") return setView({ status: "unavailable", reason: data.reason });
      } catch {
        /* try again */
      }
      if (++tries < 40) setTimeout(ask, 3000);
      else setView({ status: "unavailable", reason: "The summary is taking longer than usual. The original has the full details." });
    };
    ask();
    return () => {
      stop = true;
    };
  }, [id]);

  if (view.status === "ready") return <SummaryCard><SummaryBody summary={view.summary} /></SummaryCard>;
  const words = view.status === "pending" ? "Writing the plain-English summary. It usually takes under a minute." : view.reason;
  if (compact) {
    return (
      <p role="status" className="m-0 flex items-center gap-2 text-sm leading-normal text-muted">
        {view.status === "pending" && <LoadingSpinner className="h-4 w-4 flex-none animate-spin text-brand" />}
        {words}
      </p>
    );
  }
  return (
    <SummaryCard>
      <div role="status" className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          {view.status === "pending" && <LoadingSpinner className="h-5 w-5 flex-none animate-spin text-brand" />}
          <span className="text-lg font-bold">{view.status === "pending" ? "Summary not ready yet" : "No summary for this one"}</span>
        </div>
        <p className="m-0 text-base leading-normal text-ink-2">
          {words}{" "}
          <OriginalLink href={originalUrl} kind={id.startsWith("f:") ? "filing" : "release"}
            source={id.startsWith("f:") ? "sec" : "other"} className="font-bold">Read the original on {sourceName} ↗</OriginalLink>
        </p>
      </div>
    </SummaryCard>
  );
}

export function CopyLink() {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-soft btn-lg min-h-12 text-[15px] font-bold"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          const kind = window.location.pathname.startsWith("/filing/") ? "filing" : "release";
          trackEvent({ name: "share_link_copied", data: { kind } });
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          /* the address bar still works */
        }
      }}>
      {done ? "Copied ✓" : "Copy link"}
    </button>
  );
}
