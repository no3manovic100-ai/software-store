alter table public.online_settings add column if not exists hide_qty int not null default 5;
alter table public.products add column if not exists online_hide_qty int;
