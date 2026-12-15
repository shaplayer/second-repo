import { requestArticleXDraft } from "@/lib/content/article-share";
import { db } from "@/lib/db";
import { InvalidXPostError } from "@/lib/share";
import { clientIp, json, readJson, sameOrigin } from "@/lib/web/request";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ status: "unavailable", reason: "This request must come from BigStocks." }, 403);
  const { id } = await readJson(req);
  if (typeof id !== "string" || !/^(?:f:\d{10}-\d{2}-\d{6}|n:\d{1,18})$/.test(id)) {
    return json({ status: "unavailable", reason: "We couldn't find this article." }, 400);
  }
  try {
    const result = await requestArticleXDraft(db(), id, { visitor: await clientIp(), signal: req.signal });
    return json(result, result.status === "ready" ? 200 : 503);
  } catch (error) {
    console.error("[article-share] generation failed:", error);
    if (error instanceof InvalidXPostError) return json({ status: "unavailable", reason: error.message }, 422);
    return json({ status: "unavailable", reason: "We couldn't generate a post. Please share the original title instead." }, 503);
  }
}
