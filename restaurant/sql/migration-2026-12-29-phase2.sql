-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-29-phase2.sql
-- دفعة v2026-12-29.10: قنوات طلبات بعمولة، تعليق طلبات، استرجاع،
-- بطاقات هدايا، ولاء، جرد مخزون، استخدامات كوبونات، إعدادات إضافية.
-- شغّله مرة واحدة في Supabase SQL Editor (مشروع Restaurant pos).
-- الملف idempotent: إعادة تشغيله لا تكسر ولا تكرر البيانات.
-- الواجهة بتشتغل قبل تنفيذه (fallback محلي) وبعده (حفظ على السيرفر).
-- لا فاتورة إلكترونية ولا بوابة كارت ولا محاسبة كاملة — خارج النطاق.
-- =====================================================================

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

-- ---------- قنوات الطلبات (طلبات / المنيوز / واتساب...) ----------
create table if not exists public.order_channels (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  code text not null,
  name text not null,
  commission_rate numeric(6,2) not null default 0,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, code)
);
drop trigger if exists trg_order_channels_updated_at on public.order_channels;
create trigger trg_order_channels_updated_at before update on public.order_channels
  for each row execute function public.set_updated_at();

-- ربط الطلب بقناة خارجية + العمولة المحسوبة وقت الطلب
create table if not exists public.order_channel_links (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  channel_id uuid not null references public.order_channels(id) on delete cascade,
  aggregator_ref text,
  commission_rate numeric(6,2) not null default 0,
  commission_amount numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_order_channel_links_updated_at on public.order_channel_links;
create trigger trg_order_channel_links_updated_at before update on public.order_channel_links
  for each row execute function public.set_updated_at();

-- ---------- طلبات معلّقة (تعليق واستدعاء) ----------
create table if not exists public.held_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  label text,
  cart jsonb not null default '{}'::jsonb,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_held_orders_updated_at on public.held_orders;
create trigger trg_held_orders_updated_at before update on public.held_orders
  for each row execute function public.set_updated_at();

-- ---------- الاسترجاع (refund) بسبب واعتماد مدير ----------
create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  method text not null default 'cash' check (method in ('cash','instapay','wallet','credit')),
  reason text,
  user_id uuid references public.app_users(id) on delete set null,
  approved_by uuid references public.app_users(id) on delete set null,
  shift_id uuid references public.shifts(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_refunds_updated_at on public.refunds;
create trigger trg_refunds_updated_at before update on public.refunds
  for each row execute function public.set_updated_at();

-- ---------- بطاقات الهدايا ----------
create table if not exists public.gift_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  code text not null,
  initial_balance numeric(12,2) not null default 0,
  balance numeric(12,2) not null default 0,
  status text not null default 'active' check (status in ('active','used','disabled')),
  customer_name text,
  customer_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, code)
);
drop trigger if exists trg_gift_cards_updated_at on public.gift_cards;
create trigger trg_gift_cards_updated_at before update on public.gift_cards
  for each row execute function public.set_updated_at();

create table if not exists public.gift_card_ledger (
  id uuid primary key default gen_random_uuid(),
  gift_card_id uuid not null references public.gift_cards(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  type text not null default 'redeem' check (type in ('issue','redeem','adjust')),
  amount numeric(12,2) not null default 0,
  balance_after numeric(12,2) not null default 0,
  note text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- سجل نقاط الولاء ----------
create table if not exists public.loyalty_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  points int not null default 0,
  type text not null default 'earn' check (type in ('earn','redeem','adjust')),
  note text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- جرد المخزون ----------
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  status text not null default 'completed' check (status in ('draft','completed')),
  note text,
  user_id uuid references public.app_users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_stock_counts_updated_at on public.stock_counts;
create trigger trg_stock_counts_updated_at before update on public.stock_counts
  for each row execute function public.set_updated_at();

create table if not exists public.stock_count_items (
  id uuid primary key default gen_random_uuid(),
  count_id uuid not null references public.stock_counts(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  system_qty numeric(12,3) not null default 0,
  counted_qty numeric(12,3) not null default 0,
  variance numeric(12,3) not null default 0,
  unit_cost numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- استخدامات الكوبونات ----------
create table if not exists public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  coupon_id uuid not null references public.coupons(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  customer_phone text,
  discount_amount numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- إعدادات إضافية مفتاح/قيمة (مشغول، إيقاف أونلاين، ولاء، حظر) ----------
create table if not exists public.app_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  key text not null,
  value text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, key)
);
drop trigger if exists trg_app_settings_updated_at on public.app_settings;
create trigger trg_app_settings_updated_at before update on public.app_settings
  for each row execute function public.set_updated_at();

-- ---------- توسيعات على جداول موجودة ----------
alter table public.coupons add column if not exists max_uses int;
alter table public.coupons add column if not exists used_count int not null default 0;
alter table public.coupons add column if not exists max_per_customer int;

alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check
  check (method in ('cash','instapay','wallet','credit','gift_card','loyalty'));

alter table public.orders drop constraint if exists orders_channel_check;
alter table public.orders add constraint orders_channel_check
  check (channel in ('pos','online','phone','whatsapp','talabat','elmenus','qr'));

alter table public.stock_movements drop constraint if exists stock_movements_type_check;
alter table public.stock_movements add constraint stock_movements_type_check
  check (type in ('purchase','consumption','waste','adjustment','count','transfer_in','transfer_out'));

-- ---------- فهارس ----------
create index if not exists idx_order_channels_tenant on public.order_channels (tenant_id);
create index if not exists idx_order_channel_links_channel on public.order_channel_links (channel_id);
create index if not exists idx_held_orders_tenant on public.held_orders (tenant_id, created_at desc);
create index if not exists idx_refunds_order on public.refunds (order_id);
create index if not exists idx_refunds_tenant_created on public.refunds (tenant_id, created_at desc);
create index if not exists idx_gift_cards_tenant on public.gift_cards (tenant_id);
create index if not exists idx_gift_card_ledger_card on public.gift_card_ledger (gift_card_id, created_at desc);
create index if not exists idx_loyalty_ledger_customer on public.loyalty_ledger (customer_id, created_at desc);
create index if not exists idx_stock_counts_branch on public.stock_counts (branch_id, created_at desc);
create index if not exists idx_stock_count_items_count on public.stock_count_items (count_id);
create index if not exists idx_coupon_redemptions_coupon on public.coupon_redemptions (coupon_id, created_at desc);
create index if not exists idx_app_settings_tenant on public.app_settings (tenant_id);

-- ---------- RLS (نفس سياسة الوضع التجريبي الحالية) ----------
alter table public.order_channels enable row level security;
drop policy if exists demo_all_access on public.order_channels;
create policy demo_all_access on public.order_channels for all to anon, authenticated using (true) with check (true);
alter table public.order_channel_links enable row level security;
drop policy if exists demo_all_access on public.order_channel_links;
create policy demo_all_access on public.order_channel_links for all to anon, authenticated using (true) with check (true);
alter table public.held_orders enable row level security;
drop policy if exists demo_all_access on public.held_orders;
create policy demo_all_access on public.held_orders for all to anon, authenticated using (true) with check (true);
alter table public.refunds enable row level security;
drop policy if exists demo_all_access on public.refunds;
create policy demo_all_access on public.refunds for all to anon, authenticated using (true) with check (true);
alter table public.gift_cards enable row level security;
drop policy if exists demo_all_access on public.gift_cards;
create policy demo_all_access on public.gift_cards for all to anon, authenticated using (true) with check (true);
alter table public.gift_card_ledger enable row level security;
drop policy if exists demo_all_access on public.gift_card_ledger;
create policy demo_all_access on public.gift_card_ledger for all to anon, authenticated using (true) with check (true);
alter table public.loyalty_ledger enable row level security;
drop policy if exists demo_all_access on public.loyalty_ledger;
create policy demo_all_access on public.loyalty_ledger for all to anon, authenticated using (true) with check (true);
alter table public.stock_counts enable row level security;
drop policy if exists demo_all_access on public.stock_counts;
create policy demo_all_access on public.stock_counts for all to anon, authenticated using (true) with check (true);
alter table public.stock_count_items enable row level security;
drop policy if exists demo_all_access on public.stock_count_items;
create policy demo_all_access on public.stock_count_items for all to anon, authenticated using (true) with check (true);
alter table public.coupon_redemptions enable row level security;
drop policy if exists demo_all_access on public.coupon_redemptions;
create policy demo_all_access on public.coupon_redemptions for all to anon, authenticated using (true) with check (true);
alter table public.app_settings enable row level security;
drop policy if exists demo_all_access on public.app_settings;
create policy demo_all_access on public.app_settings for all to anon, authenticated using (true) with check (true);

-- ---------- بيانات تجريبية للمطعم demo (لو موجود) ----------
insert into public.order_channels (id, tenant_id, branch_id, code, name, commission_rate, is_active, sort_order)
select v.id, t.id, b.id, v.code, v.name, v.rate, true, v.ord
from public.tenants t
join public.branches b on b.tenant_id = t.id
cross join (values
  ('10000040-0000-4000-8000-000000000001'::uuid, 'talabat', 'طلبات Talabat', 20, 1),
  ('10000040-0000-4000-8000-000000000002'::uuid, 'elmenus', 'المنيوز elmenus', 15, 2),
  ('10000040-0000-4000-8000-000000000003'::uuid, 'whatsapp', 'واتساب مباشر', 0, 3)
) as v(id, code, name, rate, ord)
where t.code = 'demo'
on conflict (id) do nothing;

insert into public.gift_cards (id, tenant_id, code, initial_balance, balance, status, customer_name)
select v.id, t.id, v.code, v.bal, v.bal, 'active', v.cname
from public.tenants t
cross join (values
  ('10000041-0000-4000-8000-000000000001'::uuid, 'GIFT500', 500, 'بطاقة تجريبية'),
  ('10000041-0000-4000-8000-000000000002'::uuid, 'GIFT200', 200, 'بطاقة تجريبية')
) as v(id, code, bal, cname)
where t.code = 'demo'
on conflict (id) do nothing;

insert into public.app_settings (id, tenant_id, branch_id, key, value)
select v.id, t.id, b.id, v.key, v.value
from public.tenants t
join public.branches b on b.tenant_id = t.id
cross join (values
  ('10000042-0000-4000-8000-000000000001'::uuid, 'busy_mode', '0'),
  ('10000042-0000-4000-8000-000000000002'::uuid, 'busy_extra_minutes', '20'),
  ('10000042-0000-4000-8000-000000000003'::uuid, 'prep_minutes', '25'),
  ('10000042-0000-4000-8000-000000000004'::uuid, 'loyalty_earn_divisor', '10'),
  ('10000042-0000-4000-8000-000000000005'::uuid, 'loyalty_point_value', '0.1')
) as v(id, key, value)
where t.code = 'demo'
on conflict (id) do nothing;
