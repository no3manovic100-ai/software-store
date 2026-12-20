alter table public.systems add column if not exists sort_order integer default 0;
alter table public.systems add column if not exists trial_days integer default 14;
