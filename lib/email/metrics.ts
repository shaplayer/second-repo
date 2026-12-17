import { z } from "zod";

const count = z.number().finite().nonnegative();
const rate = z.number().finite().nonnegative().nullable();
const metricsResponse = z.object({
  start_date: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  end_date: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  totals: z.object({
    sent: count,
    delivered: count,
    bounced: count,
    failed: count,
    complained: count,
    unique_opened: count,
    unique_clicked: count,
    open_rate: rate,
    click_rate: rate,
  }),
});

export type EmailMetrics = z.infer<typeof metricsResponse> & { fetchedAt: string };

export async function getResendMetrics(key: string, fetcher: typeof fetch = fetch): Promise<EmailMetrics> {
  const url = new URL("https://api.resend.com/emails/metrics");
  url.searchParams.set("metrics", "sent,delivered,bounced,failed,complained,unique_opened,unique_clicked,open_rate,click_rate");
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Resend metrics request failed with status ${response.status}`);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("Resend returned invalid metrics JSON");
  }
  const parsed = metricsResponse.safeParse(data);
  if (!parsed.success) throw new Error("Resend returned invalid metrics");
  return { ...parsed.data, fetchedAt: new Date().toISOString() };
}
