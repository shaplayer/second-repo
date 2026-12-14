import { readContentArticles, type ContentDb, type ContentEvidence, type ContentSummary } from "../data/content";
import { generateSocialDrafts, generateSummaryForPeriod, openRouterAgent } from "./agents";

type ClaimedRun = {
  id: string;
  revision: number;
  generation_token: string;
  generation_stage: "summary" | "social";
  range_start: Date;
  range_end: Date;
  instructions: string;
  summary_data: ContentSummary | null;
  evidence: ContentEvidence[] | null;
};

type Options = {
  signal?: AbortSignal;
  provider?: typeof openRouterAgent;
  summary?: typeof generateSummaryForPeriod;
  social?: typeof generateSocialDrafts;
};

export async function processContentGeneration(db: ContentDb, options: Options = {}): Promise<boolean> {
  await db.query(
    `update public.admin_content_runs
        set generation_status = 'failed', generation_error = 'Generation was interrupted. Try again.',
            generation_token = null, generation_claimed_at = null, revision = revision + 1, updated_at = now()
      where generation_status = 'working' and generation_claimed_at < now() - interval '5 minutes'`,
  );
  const { rows } = await db.query<ClaimedRun>(
    `update public.admin_content_runs set generation_status = 'working', generation_claimed_at = now(),
       generation_token = gen_random_uuid(), revision = revision + 1, updated_at = now()
     where id = (select id from public.admin_content_runs where generation_status = 'queued'
       order by updated_at, id limit 1 for update skip locked)
     returning id, revision, generation_token, generation_stage, range_start, range_end, instructions, summary_data, evidence`,
  );
  const run = rows[0];
  if (!run) return false;
  const guard = [run.id, run.revision, run.generation_token];
  try {
    const provider = (options.provider ?? openRouterAgent)();
    const agentOptions = { ...provider, signal: options.signal, instructions: run.instructions };
    if (run.generation_stage === "summary") {
      const { summary, evidence } = await (options.summary ?? generateSummaryForPeriod)(
        db, { start: new Date(run.range_start).toISOString(), end: new Date(run.range_end).toISOString() }, agentOptions,
      );
      const text = [summary.headline, ...summary.points.map((point) => `- ${point.text} [${point.sourceIds.join(", ")}]`),
        ...summary.gaps.map((gap) => `Gap: ${gap}`)].join("\n");
      const sources = evidence.map(({ text: _text, ...article }) => article);
      const saved = await db.query(
        `update public.admin_content_runs set summary = $4, summary_data = $5::jsonb, evidence = $6::jsonb,
           sources = $7::jsonb, generation_status = 'completed', generation_error = null,
           generation_token = null, generation_claimed_at = null, revision = revision + 1, updated_at = now()
         where id = $1 and revision = $2 and generation_token = $3 and generation_status = 'working'`,
        [...guard, text, JSON.stringify(summary), JSON.stringify(evidence), JSON.stringify(sources)],
      );
      if (!saved.rowCount) console.warn(`[admin content] discarded stale summary result for ${run.id}.`);
    } else {
      if (!run.summary_data || !run.evidence) throw new Error("Approved summary or its evidence is missing.");
      const period = { start: new Date(run.range_start).toISOString(), end: new Date(run.range_end).toISOString() };
      for (const kind of ["original", "existing_summary"] as const) {
        const ids = run.evidence.filter((item) => item.textKind === kind).map((item) => item.id);
        if (!ids.length) continue;
        const permitted = await readContentArticles(db, period, ids, kind);
        if (ids.some((id) => !permitted.some((item) => item.id === id))) {
          throw new Error("A cited source is no longer available or permitted.");
        }
      }
      const social = await (options.social ?? generateSocialDrafts)(run.summary_data, run.evidence, agentOptions);
      const drafts = { x: social.x.text, redditTitle: social.reddit.title, redditBody: social.reddit.body };
      const saved = await db.query(
        `update public.admin_content_runs set social_data = $4::jsonb, social_output = $5::jsonb, drafts = $5::jsonb,
           generation_status = 'completed', generation_error = null, generation_token = null,
           generation_claimed_at = null, revision = revision + 1, updated_at = now()
         where id = $1 and revision = $2 and generation_token = $3 and generation_status = 'working'`,
        [...guard, JSON.stringify(social), JSON.stringify(drafts)],
      );
      if (!saved.rowCount) console.warn(`[admin content] discarded stale social result for ${run.id}.`);
    }
  } catch (error) {
    console.error(`[admin content] ${run.generation_stage} generation failed for ${run.id}:`, error);
    const failed = await db.query(
      `update public.admin_content_runs set generation_status = 'failed',
         generation_error = 'Generation failed. Check worker logs and try again.',
         generation_token = null, generation_claimed_at = null, revision = revision + 1, updated_at = now()
       where id = $1 and revision = $2 and generation_token = $3 and generation_status = 'working'`,
      guard,
    );
    if (!failed.rowCount) console.warn(`[admin content] could not record failure for stale run ${run.id}.`);
  }
  return true;
}
