alter table public.admin_content_runs
  drop constraint admin_content_runs_preset_check;

alter table public.admin_content_runs
  add constraint admin_content_runs_preset_check
  check (preset in ('quarter_hour', 'hourly', 'daily', 'weekly', 'custom'));
