"use client";

import type { ContentRun, Drafts } from "@/lib/content/admin-runs";
import { DRAFT_LIMITS } from "@/lib/content/constants";

type Props = {
  selected: ContentRun;
  drafts: Drafts | null;
  busy: boolean;
  stale: boolean;
  generating: boolean;
  dirty: boolean;
  onGenerate: () => void;
  onUpdateDraft: (key: keyof Drafts, value: string) => void;
  onSave: () => void;
  onCopy: (text: string) => void;
};

export function SocialDrafts({
  selected,
  drafts,
  busy,
  stale,
  generating,
  dirty,
  onGenerate,
  onUpdateDraft,
  onSave,
  onCopy,
}: Props) {
  return (
    <section className="flex min-w-0 flex-col gap-4 border-t border-line-soft pt-4">
      <h3 className="m-0 text-base font-bold">2. Social drafts</h3>
      {!drafts ? (
        <div>
          <button
            className="btn btn-dark"
            disabled={busy || stale || generating || selected.provenance === "mock"}
            onClick={onGenerate}
          >
            {generating
              ? "Generating…"
              : selected.generation_status === "failed"
                ? "Retry draft generation"
                : "Generate drafts"}
          </button>
        </div>
      ) : (
        <>
          <p className="m-0 text-sm text-ink-2">
            Edit and save before sharing.{" "}
            {selected.provenance === "mock"
              ? "These are mock drafts."
              : "AI-generated. Can contain mistakes."}{" "}
            Check them before posting.
          </p>
          {selected.social_output && (
            <details className="min-w-0 rounded-2xl border border-line bg-inset text-sm text-ink-2">
              <summary className="cursor-pointer p-4 font-bold text-ink">Original generated drafts</summary>
              <div className="flex min-w-0 flex-col gap-4 border-t border-line p-4">
                <p className="m-0 text-muted">Compare these original drafts with your edits below.</p>
                <div className="min-w-0 rounded-2xl border border-line bg-white p-4">
                  <h4 className="m-0 text-sm font-extrabold text-ink">X</h4>
                  <p className="mb-0 mt-3 whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed">
                    {selected.social_output.x}
                  </p>
                </div>
                <div className="min-w-0 rounded-2xl border border-line bg-white p-4">
                  <h4 className="m-0 text-sm font-extrabold text-ink">Reddit</h4>
                  <p className="mb-0 mt-3 whitespace-pre-wrap [overflow-wrap:anywhere] font-bold leading-relaxed text-ink">
                    {selected.social_output.redditTitle}
                  </p>
                  <p className="mb-0 mt-3 whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed">
                    {selected.social_output.redditBody}
                  </p>
                </div>
              </div>
            </details>
          )}
          {([
            ["X draft", "x", DRAFT_LIMITS.x, 5],
            ["Reddit title", "redditTitle", DRAFT_LIMITS.redditTitle, 2],
            ["Reddit body", "redditBody", DRAFT_LIMITS.savedRedditBody, 12],
          ] as const).map(([label, key, max, rows]) => (
            <label key={key} className="flex min-w-0 flex-col gap-2 text-sm font-bold">
              {label}
              <textarea
                className="field !min-h-[72px] resize-y font-normal leading-relaxed"
                rows={rows}
                value={drafts[key]}
                maxLength={max}
                disabled={busy}
                onChange={(event) => onUpdateDraft(key, event.target.value)}
              />
            </label>
          ))}
          <div>
            <button className="btn btn-dark" disabled={busy || stale || !dirty} onClick={onSave}>
              {busy ? "Saving…" : "Save drafts"}
            </button>
          </div>
          {dirty && (
            <p className="m-0 text-sm text-amber">Save your edits before sharing or switching runs.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <a
              className="btn btn-soft"
              href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(drafts.x)}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={dirty || busy || stale}
              onClick={(event) => {
                if (dirty || busy || stale) event.preventDefault();
              }}
            >
              Open X
            </a>
            <button
              className="btn btn-soft"
              disabled={dirty || busy || stale}
              onClick={() => onCopy(drafts.x)}
            >
              Copy X draft
            </button>
            <a
              className="btn btn-soft"
              href="https://www.reddit.com/submit"
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={dirty || busy || stale}
              onClick={(event) => {
                if (dirty || busy || stale) event.preventDefault();
              }}
            >
              Open Reddit
            </a>
            <button
              className="btn btn-soft"
              disabled={dirty || busy || stale}
              onClick={() => onCopy(drafts.redditTitle)}
            >
              Copy Reddit title
            </button>
            <button
              className="btn btn-soft"
              disabled={dirty || busy || stale}
              onClick={() => onCopy(drafts.redditBody)}
            >
              Copy Reddit body
            </button>
          </div>
          <p className="m-0 text-sm text-muted">
            Opening a social site does not publish the draft. Paste it manually if needed.
          </p>
        </>
      )}
    </section>
  );
}
