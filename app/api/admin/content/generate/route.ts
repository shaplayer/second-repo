import { generationInput, queueGeneration } from "@/lib/content/admin-runs";
import { db } from "@/lib/db";
import { currentUser, json, readJson, sameOrigin } from "@/lib/web/request";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, error: "Request not allowed." }, 403);
  const user = await currentUser();
  if (!user?.isAdmin) return json({ ok: false, error: "Staff access is required." }, 403);
  const parsed = generationInput.safeParse(await readJson(req));
  if (!parsed.success) return json({ ok: false, error: "Invalid generation request." }, 400);
  try {
    const run = await queueGeneration(db(), parsed.data);
    return run ? json({ ok: true, run }, 202) : json({ ok: false, error: "This run changed or is no longer at this step. Reload it before continuing." }, 409);
  } catch (error) {
    console.error("[admin content] could not queue generation:", error);
    return json({ ok: false, error: "Could not queue content generation." }, 500);
  }
}
