import { applyRunAction, createRun, deleteRun, listRuns, runAction, runDelete, runInput } from "@/lib/content/admin-runs";
import { db } from "@/lib/db";
import { currentUser, json, readJson, sameOrigin } from "@/lib/web/request";

export async function GET() {
  const user = await currentUser();
  if (!user?.isAdmin) return json({ ok: false, error: "Staff access is required." }, 403);
  try {
    return json({ ok: true, runs: await listRuns(db()) });
  } catch (error) {
    console.error("[admin content] could not load runs:", error);
    return json({ ok: false, error: "Could not load content runs." }, 500);
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, error: "Request not allowed." }, 403);
  const user = await currentUser();
  if (!user?.isAdmin) return json({ ok: false, error: "Staff access is required." }, 403);
  const parsed = runInput.safeParse(await readJson(req));
  if (!parsed.success) return json({ ok: false, error: "Enter a valid time range and instructions." }, 400);
  try {
    return json({ ok: true, run: await createRun(db(), parsed.data, user.id) });
  } catch (error) {
    console.error("[admin content] could not create run:", error);
    return json({ ok: false, error: "Could not save the content run." }, 500);
  }
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, error: "Request not allowed." }, 403);
  const user = await currentUser();
  if (!user?.isAdmin) return json({ ok: false, error: "Staff access is required." }, 403);
  const parsed = runAction.safeParse(await readJson(req));
  if (!parsed.success) return json({ ok: false, error: "Invalid content update." }, 400);
  try {
    const run = await applyRunAction(db(), parsed.data);
    return run ? json({ ok: true, run }) : json({ ok: false, error: "This run changed or is no longer at this step. Reload it before continuing." }, 409);
  } catch (error) {
    console.error("[admin content] could not update run:", error);
    return json({ ok: false, error: "Could not save the content run." }, 500);
  }
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, error: "Request not allowed." }, 403);
  const user = await currentUser();
  if (!user?.isAdmin) return json({ ok: false, error: "Staff access is required." }, 403);
  const parsed = runDelete.safeParse(await readJson(req));
  if (!parsed.success) return json({ ok: false, error: "Invalid content run." }, 400);
  try {
    const deleted = await deleteRun(db(), parsed.data);
    return deleted
      ? json({ ok: true, id: deleted.id })
      : json({ ok: false, error: "This run changed or was already deleted. Reload it before continuing." }, 409);
  } catch (error) {
    console.error("[admin content] could not delete run:", error);
    return json({ ok: false, error: "Could not delete the content run." }, 500);
  }
}
