"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FeedItem } from "@/lib/data/feed";
import { trackEvent } from "@/lib/analytics/client";
import { shareLinks, validGeneratedXPost, xShareText } from "@/lib/share";
import { CopyIcon, LinkIcon, ShareIcon, SparklesIcon, XIcon } from "@/components/ui/Icons";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";

export function SharePopup({ item, headline, summaryVersion }: { item: FeedItem; headline: string; summaryVersion?: string }) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [origin, setOrigin] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setDraft(null);
    setError("");
    setGenerating(false);
    setCopyStatus("");
  }, [item.id, headline, summaryVersion]);
  const share = origin ? shareLinks(item.path, origin, headline) : null;
  const generatedShare = origin && draft ? shareLinks(item.path, origin, draft, true) : null;

  function cancelRequest() {
    request.current?.abort();
    request.current = null;
    setGenerating(false);
  }

  function closePopup() {
    cancelRequest();
    dialog.current?.close();
  }

  async function generatePost() {
    if (request.current || !share) return;
    const controller = new AbortController();
    request.current = controller;
    setGenerating(true);
    setError("");
    try {
      const response = await fetch("/api/share/x", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id }),
        signal: controller.signal,
      });
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || !("status" in result)) throw new Error("The post response was invalid.");
      if (!response.ok || result.status !== "ready") {
        throw new Error("reason" in result && typeof result.reason === "string" ? result.reason : "We couldn't generate a post.");
      }
      if (!("text" in result) || typeof result.text !== "string" || !validGeneratedXPost(result.text, share.url)) {
        throw new Error("The generated post was invalid or too long.");
      }
      if (!controller.signal.aborted) setDraft(result.text);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "We couldn't generate a post.");
    } finally {
      if (!controller.signal.aborted) setGenerating(false);
      if (request.current === controller) request.current = null;
    }
  }

  async function copy(text: string, post = false) {
    setCopyStatus("");
    try {
      await navigator.clipboard.writeText(text);
      if (!post) trackEvent({ name: "share_link_copied", data: { kind: item.kind } });
      setCopyStatus(post ? "Post copied." : "Link copied.");
    } catch {
      setCopyStatus(post ? "Could not copy the post. Select the preview text to copy it." : "Could not copy the link. Open the full page to copy it.");
    }
  }

  const preview = draft && share ? `${xShareText(draft, true)} ${share.url}` : null;
  const generateLabel = generating ? "Generating X post…" : error ? "Try generating again" : "Generate X post";
  const actionClass = "h-11 w-11 shrink-0 p-0";
  return (
    <>
      <button type="button" className="btn btn-soft h-11 w-11 shrink-0 p-0" aria-label="Share article" title="Share article" aria-haspopup="dialog"
        onClick={() => { setCopyStatus(""); dialog.current?.showModal(); }}>
        <ShareIcon className="h-5 w-5" />
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} onClose={cancelRequest}
        onCancel={(event) => { event.preventDefault(); closePopup(); }}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closePopup(); } }}
        onClick={(event) => { if (event.target === event.currentTarget) closePopup(); }}
        className="card-raised fixed inset-0 m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-lg overflow-y-auto border-0 p-0 text-ink backdrop:bg-ink/40">
        <div className="flex flex-col gap-4 p-4 sm:p-6">
          <div className="-mx-4 -mt-4 flex items-center justify-between gap-3 border-b border-line bg-inset px-4 py-3 sm:-mx-6 sm:-mt-6 sm:px-6">
            <h2 id={titleId} className="m-0 text-xl font-extrabold">Share article</h2>
            <button type="button" autoFocus className="btn btn-soft h-11 w-11 shrink-0 p-0" aria-label="Close share popup" title="Close share popup" onClick={closePopup}>
              <span aria-hidden="true" className="text-2xl">&times;</span>
            </button>
          </div>
          <p className="m-0 font-bold [overflow-wrap:anywhere]">{headline}</p>
          <div className="card-mint flex flex-col gap-3 p-4">
            {generating ? (
              <p role="status" className="m-0 flex items-center gap-2 text-sm text-ink-2">
                <LoadingSpinner className="h-4 w-4 shrink-0 animate-spin text-brand" />
                Generating X post. This may take up to a minute.
              </p>
            ) : preview ? (
              <>
                <p role="status" className="m-0 text-sm font-bold text-good">Your post is ready. Review it before sharing.</p>
                <p className="m-0 whitespace-pre-wrap text-sm text-ink-2 [overflow-wrap:anywhere]">{preview}</p>
              </>
            ) : null}
            {error && <p role="alert" className="m-0 text-sm text-bad">{error} Try again or share the original article below.</p>}
          </div>
          <div role="group" aria-label="Share actions" className="flex items-center gap-1 sm:gap-2">
            {generatedShare && preview ? (
              <>
                <a href={generatedShare.x} target="_blank" rel="noopener noreferrer" className={`btn btn-dark ${actionClass}`} aria-label="Open X with post" title="Open X with post">
                  <XIcon className="h-5 w-5" />
                </a>
                <button type="button" className={`btn btn-soft ${actionClass}`} aria-label="Copy post" title="Copy post" onClick={() => void copy(preview, true)}>
                  <CopyIcon className="h-5 w-5" />
                </button>
              </>
            ) : (
              <button type="button" className={`btn btn-dark ${actionClass}`} aria-label={generateLabel} title={generateLabel} disabled={generating || !share} onClick={() => void generatePost()}>
                {generating ? <LoadingSpinner className="h-5 w-5 animate-spin" /> : <SparklesIcon className="h-5 w-5" />}
              </button>
            )}
            {share && (
              <>
                <a href={share.x} target="_blank" rel="noopener noreferrer" className={`btn btn-soft ${actionClass}`} aria-label="Share original title on X" title="Share original title on X">
                  <XIcon className="h-5 w-5" />
                </a>
                <button type="button" className={`btn btn-soft ${actionClass}`} aria-label="Copy link" title="Copy link" onClick={() => void copy(share.url)}>
                  <LinkIcon className="h-5 w-5" />
                </button>
              </>
            )}
          </div>
          <span role="status" className="fine">{copyStatus}</span>
        </div>
      </dialog>
    </>
  );
}
