import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { getFeedItem } from "../data/feed";
import { allow, LIMITS } from "../limits";
import { InvalidXPostError, validGeneratedXPost } from "../share";
import { generateArticleXPost, openRouterAgent } from "./agents";

type Options = {
  visitor: string | null;
  signal?: AbortSignal;
  provider?: typeof openRouterAgent;
};

type ShareDraft = { status: "ready"; text: string } | { status: "unavailable"; reason: string };

export async function requestArticleXDraft(pool: Pool, id: string, options: Options): Promise<ShareDraft> {
  const client = await pool.connect();
  let locked = false;
  let releaseError: Error | undefined;
  try {
    const item = await getFeedItem(client, id);
    if (!item) return { status: "unavailable", reason: "We couldn't find this article." };
    const permission = await client.query<{ allowed: boolean }>(
      `select exists (
         select 1 from public.news_sources src
          where src.key = case when $1 = 'filing' then 'sec'
            else (select n.source from public.news n where n.id = $2::bigint) end
            and src.enabled and src.can_summarize
       ) as allowed`,
      [item.kind, item.kind === "release" ? id.slice(2) : null],
    );
    if (!permission.rows[0]?.allowed) {
      return { status: "unavailable", reason: "This source doesn't allow AI-generated posts." };
    }

    const article = {
      id,
      headline: item.headline.slice(0, 2000),
      summary: item.summary ? [item.summary.oneSentence, ...item.summary.bullets].join("\n").slice(0, 8000) : null,
    };
    const hash = createHash("sha256").update(JSON.stringify(["article-x-v1", article])).digest("hex");
    const cached = async () => {
      const { rows } = await client.query<{ draft: string }>(
        `select draft from public.article_x_drafts where item_id = $1 and input_hash = $2`, [id, hash],
      );
      return rows[0] && validGeneratedXPost(rows[0].draft) ? rows[0].draft : null;
    };
    const existing = await cached();
    if (existing) return { status: "ready", text: existing };

    const claim = await client.query<{ locked: boolean }>(
      `select pg_try_advisory_lock(hashtextextended($1, 0)) as locked`, [`article-x:${id}`],
    );
    locked = claim.rows[0]?.locked === true;
    if (!locked) return { status: "unavailable", reason: "A post is already being generated. Please try again shortly." };
    const afterClaim = await cached();
    if (afterClaim) return { status: "ready", text: afterClaim };
    if (!(await allow(client, LIMITS.sharePerVisitor, options.visitor ?? "unknown")) ||
        !(await allow(client, LIMITS.sharePerDay, "all"))) {
      return { status: "unavailable", reason: "Post generation is busy right now. Please try again later." };
    }
    /**
     * Generate the AI draft for the article using the specified provider and options.
     */
    const provider = (options.provider ?? openRouterAgent)();
    const draft = await generateArticleXPost(article, { ...provider, signal: options.signal });
    if (!validGeneratedXPost(draft)) throw new InvalidXPostError();
    await client.query(
      `insert into public.article_x_drafts (item_id, input_hash, draft)
       values ($1, $2, $3)
       on conflict (item_id) do update set input_hash = excluded.input_hash, draft = excluded.draft, updated_at = now()`,
      [id, hash, draft],
    );
    return { status: "ready", text: draft };
  } finally {
    if (locked) {
      try {
        await client.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [`article-x:${id}`]);
      } catch (error) {
        releaseError = error instanceof Error ? error : new Error(String(error));
        console.error("[article-share] failed to release lock:", releaseError);
      }
    }
    client.release(releaseError);
  }
}
