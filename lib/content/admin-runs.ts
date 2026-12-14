import type { Client, Pool, PoolClient } from "pg";
import { z } from "zod";
import type { ContentEvidence } from "../data/content";
import { DRAFT_LIMITS } from "./constants";

type Db = Pool | PoolClient | Client;

const isoDate = z.string().datetime({ offset: true });
export const runInput = z.object({
  preset: z.enum(["quarter_hour", "hourly", "daily", "weekly", "custom"]),
  start: isoDate,
  end: isoDate,
  instructions: z.string().max(10000),
}).refine((value) => Date.parse(value.start) < Date.parse(value.end), {
  message: "The end must be after the start.",
});

export const draftsInput = z.object({
  x: z.string().max(DRAFT_LIMITS.x).refine((value) => !/[^\x20-\x7e\n]/.test(value) &&
       value.replace(/https?:\/\/\S+/g, (url) => "x".repeat(Math.max(23, url.length))).length <= DRAFT_LIMITS.x,
     { message: "X draft must be ASCII and fit the weighted character limit." },
   ),
  redditTitle: z.string().max(DRAFT_LIMITS.redditTitle),
  redditBody: z.string().max(DRAFT_LIMITS.savedRedditBody),
});
export const runAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), id: z.string().uuid(), revision: z.number().int().positive() }),
  z.object({ action: z.literal("save-drafts"), id: z.string().uuid(), revision: z.number().int().positive(), drafts: draftsInput }),
]);
export const runDelete = z.object({
  id: z.string().uuid(),
  revision: z.number().int().positive(),
});
export const generationInput = z.object({
  id: z.string().uuid(),
  revision: z.number().int().positive(),
  stage: z.enum(["summary", "social"]),
});

export type Drafts = z.infer<typeof draftsInput>;
export type ContentRun = {
  id: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
  preset: z.infer<typeof runInput>["preset"];
  range_start: string;
  range_end: string;
  instructions: string;
  provenance: "mock" | "real";
  summary: string | null;
  approved_at: string | null;
  social_output: Drafts | null;
  drafts: Drafts | null;
  sources: Omit<ContentEvidence, "text">[] | null;
  generation_stage: "summary" | "social" | null;
  generation_status: "queued" | "working" | "failed" | "completed" | null;
  generation_error: string | null;
};

const runColumns = `id, created_by, created_at, updated_at, revision, preset, range_start, range_end,
  instructions, provenance, summary, approved_at, social_output, drafts, sources,
  generation_stage, generation_status, generation_error`;

export async function listRuns(db: Db): Promise<ContentRun[]> {
  return (await db.query<ContentRun>(`select ${runColumns} from public.admin_content_runs order by updated_at desc, id desc`)).rows;
}

export async function createRun(db: Db, input: z.infer<typeof runInput>, userId: string): Promise<ContentRun> {
  const { rows } = await db.query<ContentRun>(
    `insert into public.admin_content_runs (created_by, preset, range_start, range_end, instructions)
     values ($1, $2, $3, $4, $5) returning ${runColumns}`,
    [userId, input.preset, input.start, input.end, input.instructions],
  );
  return rows[0];
}

export async function applyRunAction(db: Db, input: z.infer<typeof runAction>): Promise<ContentRun | null> {
  const update = input.action === "approve"
    ? "approved_at = now()"
    : "drafts = $3::jsonb";
  const condition = input.action === "approve"
    ? "summary is not null and approved_at is null"
    : "social_output is not null";
  const values = input.action === "approve"
    ? [input.id, input.revision]
    : [input.id, input.revision, JSON.stringify(input.drafts)];
  const { rows } = await db.query<ContentRun>(
    `update public.admin_content_runs set ${update}, revision = revision + 1, updated_at = now()
     where id = $1 and revision = $2 and ${condition}
       and coalesce(generation_status, '') not in ('queued', 'working') returning ${runColumns}`, values,
  );
  return rows[0] ?? null;
}

export async function deleteRun(db: Db, input: z.infer<typeof runDelete>): Promise<{ id: string } | null> {
  const { rows } = await db.query<{ id: string }>(
    `delete from public.admin_content_runs
     where id = $1 and revision = $2 returning id`,
    [input.id, input.revision],
  );
  return rows[0] ?? null;
}

export async function queueGeneration(db: Db, input: z.infer<typeof generationInput>): Promise<ContentRun | null> {
  const condition = input.stage === "summary"
    ? "summary is null" : "summary_data is not null and evidence is not null and approved_at is not null and social_output is null";
  const { rows } = await db.query<ContentRun>(
    `update public.admin_content_runs
        set generation_stage = $3, generation_status = 'queued', generation_error = null,
            generation_claimed_at = null, generation_token = null, revision = revision + 1, updated_at = now()
      where id = $1 and revision = $2 and provenance = 'real' and ${condition}
        and coalesce(generation_status, '') not in ('queued', 'working') returning ${runColumns}`,
    [input.id, input.revision, input.stage],
  );
  return rows[0] ?? null;
}
