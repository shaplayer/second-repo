"use client";

import type { ContentRun } from "@/lib/content/admin-runs";

type Props = {
  selected: ContentRun;
  busy: boolean;
  stale: boolean;
  generating: boolean;
  onApprove: () => void;
  onGenerate: () => void;
  showDate: (value: string) => string;
};

export function ContentForReview({
  selected,
  busy,
  stale,
  generating,
  onApprove,
  onGenerate,
  showDate,
}: Props) {
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <h3 className="m-0 text-base font-bold">1. Content for review</h3>
      {selected.summary ? (
        <>
          <div className="min-w-0 rounded-2xl border border-line bg-inset p-4 text-sm text-ink-2">
            <p className="m-0 font-bold text-ink">Generated summary preview</p>
            <div className="mt-3 min-w-0 rounded-2xl border border-line bg-white p-4">
              <p className="m-0 whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">
                {selected.summary}
              </p>
            </div>
          </div>
          {selected.provenance === "real" && (
            <>
              <p className="m-0 text-sm text-muted">AI-generated. Can contain mistakes.</p>
              {selected.sources && (
                <ul className="m-0 list-disc pl-5 text-sm text-ink-2">
                  {selected.sources.map((source) => {
                    let url: URL | null = null;
                    try {
                      const parsed = new URL(source.url);
                      if (parsed.protocol === "https:" || parsed.protocol === "http:") url = parsed;
                    } catch {
                      /* Invalid source URLs cannot be linked. */
                    }
                    return (
                      <li key={source.id}>
                        [{source.id}]{" "}
                        {url ? (
                          <a href={url.href} target="_blank" rel="noopener noreferrer">
                            {source.title} ({source.source})
                          </a>
                        ) : (
                          `${source.title} (${source.source})`
                        )}
                        {source.textKind === "existing_summary" ? " — existing summary" : " — original text"}
                        {source.shortened ? " (excerpt)" : ""}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
          {selected.approved_at ? (
            <p className="m-0 text-sm text-muted">Approved {showDate(selected.approved_at)}.</p>
          ) : (
            <div>
              <button className="btn btn-dark" disabled={busy || stale || generating} onClick={onApprove}>
                Approve content
              </button>
            </div>
          )}
        </>
      ) : (
        <div>
          <button
            className="btn btn-dark"
            disabled={busy || stale || generating || selected.provenance === "mock"}
            onClick={onGenerate}
          >
            {generating
              ? "Generating…"
              : selected.generation_status === "failed"
                ? "Retry content generation"
                : "Generate content"}
          </button>
        </div>
      )}
    </section>
  );
}
