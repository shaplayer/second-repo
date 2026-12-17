"use client";

import { Suspense } from "react";
import { AdminSection } from "@/components/admin/AdminSection";
import { AdminRowsSkeleton } from "@/components/admin/AdminSkeleton";
import { EmailMetrics } from "@/components/admin/EmailMetrics";
import { TestAlertForm } from "@/components/admin/TestAlertForm";

export default function AdminEmailsPage() {
  return <>
    <EmailMetrics />
    <Suspense fallback={<section className="card flex flex-col gap-3 p-5 md:p-6" role="status" aria-busy="true">
      <h2 className="m-0 text-xl font-extrabold">Schedule a test email</h2>
      <span className="sr-only">Test emails are still loading.</span>
      <AdminRowsSkeleton />
    </section>}>
      <AdminSection title="Schedule a test email" section="test-alerts">{(data) => <TestAlertForm jobs={data} />}</AdminSection>
    </Suspense>
  </>;
}
