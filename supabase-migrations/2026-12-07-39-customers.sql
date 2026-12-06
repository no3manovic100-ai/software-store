-- 2026-12-07 build .39 — العملاء: الآجل والنقاط
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  phone text,
  address text,
  notes text,
  credit_limit bigint not null default 0,
  balance bigint not null default 0,
  points bigint not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists customers_store_idx on public.customers(store_id, name);
create unique index if not exists customers_store_phone_idx on public.customers(store_id, phone) where phone is not null and phone <> '';

create table if not exists public.customer_ledger (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  sale_id uuid,
  kind text not null check (kind in ('sale','payment','return','adjust','points_earn','points_use')),
  amount bigint not null default 0,
  points bigint not null default 0,
  note text,
  user_name text,
  created_at timestamptz not null default now()
);
create index if not exists customer_ledger_cust_idx on public.customer_ledger(customer_id, created_at desc);
create index if not exists customer_ledger_store_idx on public.customer_ledger(store_id, created_at desc);

alter table public.customers enable row level security;
alter table public.customer_ledger enable row level security;
drop policy if exists customers_no_anon on public.customers;
create policy customers_no_anon on public.customers for all to anon using (false) with check (false);
drop policy if exists customers_store_isolation on public.customers;
create policy customers_store_isolation on public.customers for all
  using (store_id = public.current_store_id()) with check (store_id = public.current_store_id());
drop policy if exists customer_ledger_no_anon on public.customer_ledger;
create policy customer_ledger_no_anon on public.customer_ledger for all to anon using (false) with check (false);
drop policy if exists customer_ledger_store_isolation on public.customer_ledger;
create policy customer_ledger_store_isolation on public.customer_ledger for all
  using (store_id = public.current_store_id()) with check (store_id = public.current_store_id());

alter table public.sales add column if not exists customer_id uuid;
alter table public.sales add column if not exists credit_amount bigint not null default 0;
alter table public.sales add column if not exists points_earned bigint not null default 0;
alter table public.sales add column if not exists points_used bigint not null default 0;

alter table public.stores add column if not exists loyalty_earn_per bigint not null default 0;
alter table public.stores add column if not exists loyalty_point_value bigint not null default 0;

alter table public.sales drop constraint if exists sales_pay_method_check;
alter table public.sales add constraint sales_pay_method_check
  check (pay_method in ('cash','card','visa','wallet','split','credit'));
alter table public.sale_payments drop constraint if exists sale_payments_method_check;
alter table public.sale_payments add constraint sale_payments_method_check
  check (method in ('cash','card','visa','wallet','credit'));

select 'mig39 ok' as result;
