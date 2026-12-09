create table public.admin_content_runs (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1,
  preset text not null check (preset in ('hourly', 'daily', 'weekly', 'custom')),
  range_start timestamptz not null,
  range_end timestamptz not null,
  instructions text not null default '',
  provenance text not null default 'mock' check (provenance = 'mock'),
  summary text,
  approved_at timestamptz,
  social_output jsonb,
  drafts jsonb,
  check (range_start < range_end)
);

alter table public.admin_content_runs enable row level security;
revoke all on public.admin_content_runs from public, anon, authenticated;
