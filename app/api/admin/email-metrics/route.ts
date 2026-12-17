import { getResendMetrics } from "@/lib/email/metrics";
import { currentUser, json } from "@/lib/web/request";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in to use the staff panel." }, 401);
  if (!user.isAdmin) return json({ error: "Only staff can view email metrics." }, 403);
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return json({ error: "Resend metrics are not configured." }, 503);
  try {
    return json(await getResendMetrics(key));
  } catch (error) {
    console.error("[admin] could not load email metrics:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Could not load email metrics. Please try again." }, 502);
  }
}
