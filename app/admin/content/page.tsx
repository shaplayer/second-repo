"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import type { ContentRun, Drafts } from "@/lib/content/admin-runs";
import { presetRange as getPresetRange, runPresets, type RunPreset } from "@/lib/content/run-presets";

const runsKey = ["admin", "content-runs"];
type Preset = ContentRun["preset"];

async function request(url: string, method = "GET", body?: unknown) {
  const response = await fetch(url, {
    method, cache: "no-store",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || "The request failed.");
  return result;
}

function localInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const minutes = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.getSeconds() ? `${minutes}:${pad(date.getSeconds())}` : minutes;
}

function localDate(value: string): Date | null {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime()) || localInput(date) !== value) return null;
  for (let minutes = -180; minutes <= 180; minutes += 15) {
    if (minutes !== 0 && localInput(new Date(date.getTime() + minutes * 60000)) === value) return null;
  }
  return date;
}

function showDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

export default function AdminContentPage() {
  const client = useQueryClient();
  const runs = useQuery<ContentRun[]>({
    queryKey: runsKey,
    queryFn: async () => (await request("/api/admin/content/runs")).runs,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => query.state.data?.some((run) =>
      run.generation_status === "queued" || run.generation_status === "working") ? 3000 : false,
  });
  const [selected, setSelected] = useState<ContentRun | null>(null);
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [preset, setPreset] = useState<Preset>("custom");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [presetRange, setPresetRange] = useState<{ start: string; end: string } | null>(null);
  const datePicker = useRef<HTMLDivElement>(null);
  const dateButtons = useRef<{ Start: HTMLButtonElement | null; End: HTMLButtonElement | null }>({ Start: null, End: null });
  const [dateEdit, setDateEdit] = useState<{ field: "Start" | "End"; original: string; day: Date | undefined; time: string } | null>(null);
  const [dateError, setDateError] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const dirty = Boolean(selected && drafts && JSON.stringify(drafts) !== JSON.stringify(selected.drafts));
  const latest = selected ? runs.data?.find((run) => run.id === selected.id) : undefined;
  const stale = Boolean(selected && latest && latest.revision !== selected.revision);
  const generating = selected?.generation_status === "queued" || selected?.generation_status === "working";

  useEffect(() => {
    if (!selected || !latest || !generating || latest.revision <= selected.revision) return;
    setSelected(latest);
    setDrafts(latest.drafts);
  }, [selected, latest, generating]);

  useEffect(() => {
    if (!dateEdit) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !datePicker.current?.contains(event.target)) setDateEdit(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [dateEdit]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    const warnNavigation = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.target === "_blank" || link.origin !== window.location.origin || link.href === window.location.href) return;
      if (!window.confirm("Discard unsaved draft edits?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", warnNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", warnNavigation, true);
    };
  }, [dirty]);

  function choose(run: ContentRun | null) {
    if (dirty && !window.confirm("Discard unsaved draft edits?")) return;
    setSelected(run);
    setDrafts(run?.drafts ?? null);
    setMessage(null);
  }

  function selectPreset(next: RunPreset) {
    const { start: startDate, end: endDate } = getPresetRange(next, new Date());
    setPreset(next);
    setStart(localInput(startDate));
    setEnd(localInput(endDate));
    setPresetRange({ start: startDate.toISOString(), end: endDate.toISOString() });
  }

  function editDate(field: "Start" | "End", value: string) {
    if (dateEdit?.field === field) {
      setDateEdit(null);
      return;
    }
    setDateError("");
    const [day, time] = value.split("T");
    setDateEdit({
      field, original: value,
      day: day ? new Date(`${day}T12:00:00`) : undefined,
      time: time || localInput(new Date()).split("T")[1],
    });
  }

  function closeDatePicker() {
    const field = dateEdit?.field;
    setDateEdit(null);
    if (field) dateButtons.current[field]?.focus();
  }

  function confirmDate() {
    if (!dateEdit?.day || !dateEdit.time) return;
    const time = dateEdit.time.length === 8 && dateEdit.time.endsWith(":00")
      ? dateEdit.time.slice(0, 5) : dateEdit.time;
    const value = `${localInput(dateEdit.day).slice(0, 10)}T${time}`;
    if (value !== dateEdit.original) {
      if (!localDate(value)) {
        setDateError("Enter a valid date and time. Times skipped or repeated during a daylight-saving change cannot be used.");
        return;
      }
      if (dateEdit.field === "Start") setStart(value);
      else setEnd(value);
      setPreset("custom");
      setPresetRange(null);
    }
    closeDatePicker();
  }

  async function perform(url: string, method: string, body: unknown, success: string) {
    setBusy(true);
    setMessage(null);
    try {
      const { run } = await request(url, method, body) as { run: ContentRun };
      setSelected(run);
      setDrafts(run.drafts);
      client.setQueryData<ContentRun[]>(runsKey, (old) => [run, ...(old ?? []).filter((item) => item.id !== run.id)]);
      setMessage({ error: false, text: success });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : "The request failed." });
    } finally {
      setBusy(false);
    }
  }

  async function deleteSelected() {
    if (!selected || busy || stale) return;
    if (!window.confirm("Permanently delete this saved run? This cannot be undone. Any unsaved draft edits will be discarded.")) return;
    setBusy(true);
    setMessage(null);
    try {
      await request("/api/admin/content/runs", "DELETE", { id: selected.id, revision: selected.revision });
      client.setQueryData<ContentRun[]>(runsKey, (old) => (old ?? []).filter((run) => run.id !== selected.id));
      setSelected(null);
      setDrafts(null);
      setMessage({ error: false, text: "Run deleted." });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : "The request failed." });
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage({ error: false, text: "Copied to clipboard." });
    } catch {
      setMessage({ error: true, text: "Could not copy. Select the text and copy it manually." });
    }
  }

  const updateDraft = (key: keyof Drafts, value: string) => {
    if (drafts) setDrafts({ ...drafts, [key]: value });
  };
  const action = (name: "approve" | "save-drafts") => {
    if (!selected) return;
    void perform("/api/admin/content/runs", "PATCH", {
      action: name, id: selected.id, revision: selected.revision,
      ...(name === "save-drafts" ? { drafts } : {}),
    }, name === "approve" ? "Content approved." : "Drafts saved.");
  };
  const generate = (stage: "summary" | "social") => {
    if (!selected) return;
    void perform(
      "/api/admin/content/generate",
      "POST",
      { id: selected.id, revision: selected.revision, stage },
      "Generation queued."
    );
  };

  return <>
    <section className="card flex flex-col gap-4 p-5 md:p-6">
      <h2 className="m-0 text-xl font-extrabold">Content generation</h2>
      <p className="m-0 text-sm text-ink-2">Generate a sourced summary for review, then create social drafts after approval. Nothing is published automatically.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-soft" disabled={busy} onClick={() => choose(null)}>New run</button>
        <button className="btn btn-soft" disabled={busy || runs.isFetching} onClick={() => void runs.refetch()}>Refresh saved runs</button>
      </div>
      {runs.isPending ? <p className="m-0 text-sm text-muted">Loading saved runs…</p> :
        runs.isError ? <p role="alert" className="m-0 text-sm text-bad">Could not load saved runs. Use refresh to try again.</p> :
        runs.data.length === 0 ? <p className="m-0 text-sm text-muted">No saved runs yet.</p> :
        <label className="flex flex-col gap-2 text-sm font-bold">
          Resume a saved run
          <select className="field font-normal" value={selected?.id ?? ""} disabled={busy} onChange={(event) => {
            const run = runs.data.find((item) => item.id === event.target.value);
            choose(run ?? null);
          }}>
            <option value="">New run</option>
            {runs.data.map((run) => <option key={run.id} value={run.id}>
              {showDate(run.range_start)} – {showDate(run.range_end)} · {run.drafts ? "Drafts" : run.approved_at ? "Approved" : run.summary ? "Review" : "Started"}
            </option>)}
          </select>
        </label>}
      {stale && <div role="alert" className="text-sm text-amber">
        This run changed elsewhere.
        <button className="btn btn-soft ml-3" disabled={busy} onClick={() => latest && choose(latest)}>Load latest version</button>
      </div>}
      {runs.isRefetchError && <p role="alert" className="m-0 text-sm text-bad">Could not refresh run status. Use refresh to try again.</p>}
    </section>

    {!selected ? <form className="card flex flex-col gap-4 p-5 md:p-6" onSubmit={(event) => {
      event.preventDefault();
      if (dateEdit) {
        setMessage({ error: true, text: "Confirm or cancel the date selection before saving." });
        return;
      }
      const startDate = localDate(start);
      const endDate = localDate(end);
      const range = presetRange ?? (startDate && endDate ? { start: startDate.toISOString(), end: endDate.toISOString() } : null);
      if (!range || Date.parse(range.start) >= Date.parse(range.end)) {
        setMessage({ error: true, text: "Enter a valid range. Times skipped or repeated during a daylight-saving change cannot be used for a custom range." });
        return;
      }
      void perform("/api/admin/content/runs", "POST", { preset, ...range, instructions }, "Run saved. Generate content when ready.");
    }}>
      <h2 className="m-0 text-xl font-extrabold">Choose a time range</h2>
      <p className="m-0 text-sm text-muted">Times are in your local time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Presets cover the time leading up to now.</p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(runPresets) as RunPreset[]).map((value) => <button key={value} type="button" className={`btn ${preset === value ? "btn-dark" : "btn-soft"}`} disabled={busy} onClick={() => selectPreset(value)}>
          {runPresets[value].label}
        </button>)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {([["Start", start], ["End", end]] as const).map(([label, value]) =>
          <div key={label} ref={dateEdit?.field === label ? datePicker : undefined} className="relative flex min-w-0 flex-col gap-2 text-sm font-bold">
            <span>{label}</span>
            <button ref={(element) => { dateButtons.current[label] = element; }} type="button"
              className="field flex min-w-0 items-center justify-between gap-2 text-left font-normal" disabled={busy}
              aria-haspopup="dialog" aria-expanded={dateEdit?.field === label} aria-controls={dateEdit?.field === label ? "date-picker" : undefined}
              aria-label={`${label}: ${value ? showDate(value) : "Select date and time"}`}
              onClick={() => editDate(label, value)}>
              <span>{value ? showDate(value) : "Select date and time"}</span>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18" />
              </svg>
            </button>
            {dateEdit?.field === label && <div id="date-picker" role="dialog" aria-label={`Choose ${label.toLowerCase()} date and time`}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeDatePicker();
                }
              }}
              className={`card-raised absolute top-full z-50 mt-2 w-[min(340px,calc(100vw-48px))] p-4 font-normal ${label === "End" ? "left-0 sm:left-auto sm:right-0" : "left-0"}`}>
              <DayPicker mode="single" required selected={dateEdit.day} defaultMonth={dateEdit.day} autoFocus
                onSelect={(day) => { setDateEdit((current) => current && { ...current, day }); setDateError(""); }}
                className="content-date-calendar" />
              <label className="mt-3 flex flex-col gap-2 text-sm font-bold">Time
                <input className="field min-w-0 font-normal" type="time" step="1" value={dateEdit.time} onChange={(event) => {
                  const time = event.target.value;
                  setDateEdit((current) => current && { ...current, time });
                  setDateError("");
                }} />
              </label>
              {dateError && <p role="alert" className="mb-0 mt-3 text-sm text-bad">{dateError}</p>}
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button className="btn btn-soft" type="button" onClick={closeDatePicker}>Cancel</button>
                <button className="btn btn-dark" type="button" disabled={!dateEdit.day || !dateEdit.time} onClick={confirmDate}>OK</button>
              </div>
            </div>}
          </div>)}
      </div>
      <label className="flex flex-col gap-2 text-sm font-bold">Instructions (optional)
        <textarea className="field !min-h-[72px] resize-y font-normal" maxLength={10000} value={instructions} disabled={busy} onChange={(event) => setInstructions(event.target.value)} />
      </label>
      <div><button className="btn btn-dark" disabled={busy} type="submit">{busy ? "Saving…" : "Save run"}</button></div>
    </form> : <section className="card flex flex-col gap-4 p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 text-xl font-extrabold">Current run {selected.provenance === "mock" && <span className="chip text-xs">Mock</span>}</h2>
        <button className="btn btn-soft" disabled={busy || stale || generating} onClick={() => void deleteSelected()}>
          {busy ? "Working…" : "Delete saved run"}
        </button>
      </div>
      <p className="m-0 text-sm text-ink-2">{showDate(selected.range_start)} – {showDate(selected.range_end)} · {selected.preset === "custom" ? "Custom" : runPresets[selected.preset].label}</p>
      {selected.instructions && <p className="m-0 whitespace-pre-wrap break-words text-sm text-ink-2"><strong>Instructions:</strong> {selected.instructions}</p>}
      {selected.provenance === "mock" && <p className="m-0 text-sm text-muted">This older run contains mock content. Start a new run to generate real content.</p>}
      {generating && <p role="status" className="m-0 text-sm text-muted">{selected.generation_status === "queued" ? "Generation is queued." : "Generation is in progress."}</p>}
      {selected.generation_status === "failed" && <p role="alert" className="m-0 text-sm text-bad">{selected.generation_error}</p>}
      <h3 className="m-0 text-base font-bold">1. Content for review</h3>
      {selected.summary ? <>
        <p className="m-0 whitespace-pre-wrap break-words text-sm text-ink-2">{selected.summary}</p>
        {selected.provenance === "real" && <>
          <p className="m-0 text-sm text-muted">AI-generated. Can contain mistakes.</p>
          {selected.sources && <ul className="m-0 list-disc pl-5 text-sm text-ink-2">
            {selected.sources.map((source) => {
              let url: URL | null = null;
              try {
                const parsed = new URL(source.url);
                if (parsed.protocol === "https:" || parsed.protocol === "http:") url = parsed;
              } catch { /* Invalid source URLs cannot be linked. */ }
              return <li key={source.id}>[{source.id}] {url ? <a href={url.href} target="_blank" rel="noopener noreferrer">{source.title} ({source.source})</a> : `${source.title} (${source.source})`}{source.textKind === "existing_summary" ? " — existing summary" : " — original text"}{source.shortened ? " (excerpt)" : ""}</li>;
            })}
          </ul>}
        </>}
        {selected.approved_at ? <p className="m-0 text-sm text-muted">Approved {showDate(selected.approved_at)}.</p> :
          <div><button className="btn btn-dark" disabled={busy || stale || generating} onClick={() => action("approve")}>Approve content</button></div>}
      </> : <div><button className="btn btn-dark" disabled={busy || stale || generating || selected.provenance === "mock"} onClick={() => generate("summary")}>{generating ? "Generating…" : selected.generation_status === "failed" ? "Retry content generation" : "Generate content"}</button></div>}
      {selected.approved_at && <>
        <h3 className="m-0 border-t border-line-soft pt-4 text-base font-bold">2. Social drafts</h3>
        {!drafts ? <div><button className="btn btn-dark" disabled={busy || stale || generating || selected.provenance === "mock"} onClick={() => generate("social")}>{generating ? "Generating…" : selected.generation_status === "failed" ? "Retry draft generation" : "Generate drafts"}</button></div> : <>
          <p className="m-0 text-sm text-ink-2">Edit and save before sharing. {selected.provenance === "mock" ? "These are mock drafts." : "AI-generated. Can contain mistakes."} Check them before posting.</p>
          {selected.social_output && <details className="text-sm text-ink-2">
            <summary className="cursor-pointer font-bold">Original generated drafts</summary>
            <p className="whitespace-pre-wrap break-words"><strong>X:</strong> {selected.social_output.x}</p>
            <p className="whitespace-pre-wrap break-words"><strong>Reddit:</strong> {selected.social_output.redditTitle}{"\n"}{selected.social_output.redditBody}</p>
          </details>}
          {([["X draft", "x", 10000], ["Reddit title", "redditTitle", 300], ["Reddit body", "redditBody", 40000]] as const).map(([label, key, max]) =>
            <label key={key} className="flex min-w-0 flex-col gap-2 text-sm font-bold">{label}
              <textarea className="field !min-h-[72px] resize-y font-normal" value={drafts[key]} maxLength={max} disabled={busy} onChange={(event) => updateDraft(key, event.target.value)} />
            </label>)}
          <div><button className="btn btn-dark" disabled={busy || stale || !dirty} onClick={() => action("save-drafts")}>{busy ? "Saving…" : "Save drafts"}</button></div>
          {dirty && <p className="m-0 text-sm text-amber">Save your edits before sharing or switching runs.</p>}
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-soft" href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(drafts.x)}`} target="_blank" rel="noopener noreferrer" aria-disabled={dirty || busy || stale} onClick={(event) => { if (dirty || busy || stale) event.preventDefault(); }}>Open X</a>
            <button className="btn btn-soft" disabled={dirty || busy || stale} onClick={() => void copy(drafts.x)}>Copy X draft</button>
            <a className="btn btn-soft" href="https://www.reddit.com/submit" target="_blank" rel="noopener noreferrer" aria-disabled={dirty || busy || stale} onClick={(event) => { if (dirty || busy || stale) event.preventDefault(); }}>Open Reddit</a>
            <button className="btn btn-soft" disabled={dirty || busy || stale} onClick={() => void copy(drafts.redditTitle)}>Copy Reddit title</button>
            <button className="btn btn-soft" disabled={dirty || busy || stale} onClick={() => void copy(drafts.redditBody)}>Copy Reddit body</button>
          </div>
          <p className="m-0 text-sm text-muted">Opening a social site does not publish the draft. Paste it manually if needed.</p>
        </>}
      </>}
    </section>}
    {message && <p role={message.error ? "alert" : "status"} className={`m-0 text-sm ${message.error ? "text-bad" : "text-muted"}`}>{message.text}</p>}
  </>;
}
