"use client";

import { useQuery } from "@tanstack/react-query";
import { AdminRequestError, emailMetricsOptions } from "@/lib/admin-query";
import { exactET } from "@/lib/time";
import { AdminRowsSkeleton } from "./AdminSkeleton";

export function EmailMetrics() {
  const query = useQuery(emailMetricsOptions());
  const denied = query.error instanceof AdminRequestError && [401, 403].includes(query.error.status);
  const metrics = denied ? undefined : query.data;
  const rate = (value: number | null) => value === null ? "Unavailable" : `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  const values = metrics && [
    ["Sent", metrics.totals.sent.toLocaleString("en-US")],
    ["Delivered", metrics.totals.delivered.toLocaleString("en-US")],
    ["Bounced", metrics.totals.bounced.toLocaleString("en-US")],
    ["Failed", metrics.totals.failed.toLocaleString("en-US")],
    ["Spam complaints", metrics.totals.complained.toLocaleString("en-US")],
    ["Opened at least once", metrics.totals.unique_opened.toLocaleString("en-US")],
    ["Clicked at least once", metrics.totals.unique_clicked.toLocaleString("en-US")],
    ["Open rate", rate(metrics.totals.open_rate)],
    ["Click rate", rate(metrics.totals.click_rate)],
  ];

  return (
    <section className="card flex flex-col gap-3 p-5 md:p-6">
      <h2 className="m-0 text-xl font-extrabold">Email metrics</h2>
      <p className="m-0 text-sm text-muted">Account-wide Resend metrics for the last seven days, including test emails. Resend may cache results for up to 15 minutes.</p>
      {query.isPending && <div role="status" aria-busy="true"><span className="sr-only">Email metrics are still loading.</span><AdminRowsSkeleton /></div>}
      {query.isError && <p role="alert" className="m-0 text-sm text-bad">
        {denied ? "Staff access is required to view email metrics."
          : query.error instanceof AdminRequestError && query.error.status === 503
          ? "Resend metrics are not configured."
          : "Could not load email metrics."}
        {metrics ? " Showing the last loaded data, which may be stale." : ""}
      </p>}
      {metrics && <>
        <p className="m-0 text-sm text-muted">Period: {exactET(metrics.start_date)} – {exactET(metrics.end_date)}. Retrieved {exactET(metrics.fetchedAt)}.</p>
        {metrics.totals.sent === 0 && <p className="m-0 text-sm text-muted">No emails were sent in this period.</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {values?.map(([label, value]) => <div key={label} className="rounded-2xl bg-inset p-3">
            <p className="m-0 text-sm text-muted">{label}</p>
            <p className="mb-0 mt-1 text-xl font-bold">{value}</p>
          </div>)}
        </div>
        <p className="m-0 text-sm text-muted">Open and click metrics require tracking on the sending domain. Zero may mean tracking is disabled.</p>
      </>}
      <button type="button" className="btn btn-soft self-start" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? "Refreshing…" : "Refresh metrics"}
      </button>
    </section>
  );
}
