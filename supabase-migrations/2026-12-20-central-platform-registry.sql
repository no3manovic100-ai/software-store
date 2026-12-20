-- Jahiz central platform (Direction A): products stay independent; registry + customers + subscriptions central.
alter table public.systems add column if not exists app_url text;
alter table public.systems add column if not exists backend_ref text;
alter table public.systems add column if not exists current_version text;
alter table public.systems add column if not exists product_status text not null default 'active';
update public.systems set app_url='https://midobadr12026.github.io/cashier-mido-app/', backend_ref='javdpzrooqbubpxcsvas', current_version='2026-12-20.5' where slug='supermarket';
update public.systems set app_url='https://no3manovic100-ai.github.io/software-store/clothing-pos/', backend_ref='usvjempuolhcfqokssby' where slug='clothes';

create table if not exists public.platform_customers(
 id uuid primary key default gen_random_uuid(), name text not null, phone text, email text,
 status text not null default 'active', notes text, created_at timestamptz not null default now());
create table if not exists public.customer_products(
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references public.platform_customers(id) on delete cascade,
 system_id uuid references public.systems(id) on delete set null,
 system_slug text not null, tenant_ref text, plan text not null default 'monthly',
 status text not null default 'trial', starts_at date, ends_at date,
 features jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
 unique(customer_id, system_slug, tenant_ref));
create table if not exists public.platform_payments(
 id uuid primary key default gen_random_uuid(),
 customer_product_id uuid references public.customer_products(id) on delete cascade,
 amount numeric not null default 0, method text, paid_at timestamptz not null default now(), notes text);
create table if not exists public.support_tickets(
 id uuid primary key default gen_random_uuid(),
 customer_id uuid references public.platform_customers(id) on delete set null,
 system_slug text, title text not null, status text not null default 'open',
 created_at timestamptz not null default now());
alter table public.platform_customers enable row level security;
alter table public.customer_products enable row level security;
alter table public.platform_payments enable row level security;
alter table public.support_tickets enable row level security;
drop policy if exists "auth manage platform_customers" on public.platform_customers;
create policy "auth manage platform_customers" on public.platform_customers for all to authenticated using(true) with check(true);
drop policy if exists "auth manage customer_products" on public.customer_products;
create policy "auth manage customer_products" on public.customer_products for all to authenticated using(true) with check(true);
drop policy if exists "auth manage platform_payments" on public.platform_payments;
create policy "auth manage platform_payments" on public.platform_payments for all to authenticated using(true) with check(true);
drop policy if exists "auth manage support_tickets" on public.support_tickets;
create policy "auth manage support_tickets" on public.support_tickets for all to authenticated using(true) with check(true);
grant select,insert,update,delete on public.platform_customers,public.customer_products,public.platform_payments,public.support_tickets to authenticated;
