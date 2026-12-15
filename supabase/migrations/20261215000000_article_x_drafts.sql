create table public.article_x_drafts (
  item_id text primary key,
  input_hash text not null,
  draft text not null,
  updated_at timestamptz not null default now()
);

alter table public.article_x_drafts enable row level security;
revoke all on public.article_x_drafts from public, anon, authenticated;
