alter table public.admin_content_runs
  drop constraint admin_content_runs_provenance_check;

alter table public.admin_content_runs
  alter column provenance set default 'real',
  add constraint admin_content_runs_provenance_check check (provenance in ('mock', 'real')),
  add column summary_data jsonb,
  add column evidence jsonb,
  add column sources jsonb,
  add column social_data jsonb,
  add column generation_stage text check (generation_stage in ('summary', 'social')),
  add column generation_status text check (generation_status in ('queued', 'working', 'failed', 'completed')),
  add column generation_error text,
  add column generation_claimed_at timestamptz,
  add column generation_token uuid;
