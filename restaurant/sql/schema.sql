-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | schema.sql
-- سيستم متعدد مطاعم وفروع (tenant + branch)، عربي RTL، جنيه مصري (EGP).
-- شغّل الملف ده مرة واحدة في Supabase SQL Editor، وبعده seed.sql.
-- الملف idempotent قدر الإمكان: إعادة تشغيله لا تكسر الجداول الموجودة.
-- ملحوظة: لا توجد جداول فاتورة إلكترونية ولا بوابة دفع كارت ولا محاسبة
-- كاملة ولا شؤون موظفين — خارج النطاق بقرار المالك.
-- =====================================================================

create extension if not exists pgcrypto;

-- دالة تحديث updated_at تلقائيًا
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- tenants
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_tenants_updated_at on public.tenants;
create trigger trg_tenants_updated_at before update on public.tenants
  for each row execute function public.set_updated_at();

-- branches
create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  address text,
  phone text,
  whatsapp text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_branches_updated_at on public.branches;
create trigger trg_branches_updated_at before update on public.branches
  for each row execute function public.set_updated_at();

-- app_users
create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete set null,
  username text not null,
  password_demo text,
  pin text,
  full_name text,
  role text not null default 'cashier' check (role in ('admin','cashier','waiter','kitchen','driver')),
  is_active boolean not null default true,
  unique (tenant_id, username),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_app_users_updated_at on public.app_users;
create trigger trg_app_users_updated_at before update on public.app_users
  for each row execute function public.set_updated_at();

-- categories
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_categories_updated_at on public.categories;
create trigger trg_categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

-- menu_items
create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  description text,
  price numeric(12,2) not null default 0 check (price >= 0),
  image_url text,
  station text check (station in ('grill','oven','fryer','cold','drinks')),
  is_available boolean not null default true,
  sort_order int not null default 0,
  prep_minutes int,
  is_featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_menu_items_updated_at on public.menu_items;
create trigger trg_menu_items_updated_at before update on public.menu_items
  for each row execute function public.set_updated_at();

-- item_variants
create table if not exists public.item_variants (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.menu_items(id) on delete cascade,
  name text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  sort_order int not null default 0,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_item_variants_updated_at on public.item_variants;
create trigger trg_item_variants_updated_at before update on public.item_variants
  for each row execute function public.set_updated_at();

-- modifier_groups
create table if not exists public.modifier_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  min_select int not null default 0 check (min_select >= 0),
  max_select int not null default 1 check (max_select >= 1),
  is_required boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_modifier_groups_updated_at on public.modifier_groups;
create trigger trg_modifier_groups_updated_at before update on public.modifier_groups
  for each row execute function public.set_updated_at();

-- modifiers
create table if not exists public.modifiers (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.modifier_groups(id) on delete cascade,
  name text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  is_available boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_modifiers_updated_at on public.modifiers;
create trigger trg_modifiers_updated_at before update on public.modifiers
  for each row execute function public.set_updated_at();

-- item_modifier_groups
create table if not exists public.item_modifier_groups (
  item_id uuid not null references public.menu_items(id) on delete cascade,
  group_id uuid not null references public.modifier_groups(id) on delete cascade,
  sort_order int not null default 0,
  primary key (item_id, group_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_item_modifier_groups_updated_at on public.item_modifier_groups;
create trigger trg_item_modifier_groups_updated_at before update on public.item_modifier_groups
  for each row execute function public.set_updated_at();

-- dining_areas
create table if not exists public.dining_areas (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  name text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_dining_areas_updated_at on public.dining_areas;
create trigger trg_dining_areas_updated_at before update on public.dining_areas
  for each row execute function public.set_updated_at();

-- dining_tables
create table if not exists public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  area_id uuid references public.dining_areas(id) on delete set null,
  label text not null,
  capacity int not null default 4 check (capacity > 0),
  status text not null default 'free' check (status in ('free','occupied','bill_requested','reserved','dirty')),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_dining_tables_updated_at on public.dining_tables;
create trigger trg_dining_tables_updated_at before update on public.dining_tables
  for each row execute function public.set_updated_at();

-- kitchen_stations
create table if not exists public.kitchen_stations (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  name text not null,
  code text,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_kitchen_stations_updated_at on public.kitchen_stations;
create trigger trg_kitchen_stations_updated_at before update on public.kitchen_stations
  for each row execute function public.set_updated_at();

-- delivery_zones
create table if not exists public.delivery_zones (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  name text not null,
  fee numeric(12,2) not null default 0 check (fee >= 0),
  min_order numeric(12,2) not null default 0 check (min_order >= 0),
  eta_minutes int,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_delivery_zones_updated_at on public.delivery_zones;
create trigger trg_delivery_zones_updated_at before update on public.delivery_zones
  for each row execute function public.set_updated_at();

-- drivers
create table if not exists public.drivers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  name text not null,
  phone text,
  vehicle text,
  is_active boolean not null default true,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_drivers_updated_at on public.drivers;
create trigger trg_drivers_updated_at before update on public.drivers
  for each row execute function public.set_updated_at();

-- customers
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  phone text,
  loyalty_points int not null default 0,
  credit_balance numeric(12,2) not null default 0,
  credit_limit numeric(12,2) not null default 0,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

-- customer_addresses
create table if not exists public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  label text,
  zone_id uuid references public.delivery_zones(id) on delete set null,
  address text,
  landmark text,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_customer_addresses_updated_at on public.customer_addresses;
create trigger trg_customer_addresses_updated_at before update on public.customer_addresses
  for each row execute function public.set_updated_at();

-- ingredients
create table if not exists public.ingredients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  unit text not null default 'kg' check (unit in ('kg','g','liter','ml','piece','pack')),
  stock_qty numeric(12,3) not null default 0,
  low_threshold numeric(12,3) not null default 0,
  cost_per_unit numeric(12,2) not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_ingredients_updated_at on public.ingredients;
create trigger trg_ingredients_updated_at before update on public.ingredients
  for each row execute function public.set_updated_at();

-- recipes
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.menu_items(id) on delete cascade,
  variant_id uuid references public.item_variants(id) on delete cascade,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_recipes_updated_at on public.recipes;
create trigger trg_recipes_updated_at before update on public.recipes
  for each row execute function public.set_updated_at();

-- recipe_lines
create table if not exists public.recipe_lines (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  qty numeric(12,3) not null default 0 check (qty >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_recipe_lines_updated_at on public.recipe_lines;
create trigger trg_recipe_lines_updated_at before update on public.recipe_lines
  for each row execute function public.set_updated_at();

-- suppliers
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  phone text,
  balance numeric(12,2) not null default 0,
  address text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_suppliers_updated_at on public.suppliers;
create trigger trg_suppliers_updated_at before update on public.suppliers
  for each row execute function public.set_updated_at();

-- purchase_orders
create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','received','partial','cancelled')),
  total numeric(12,2) not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_purchase_orders_updated_at on public.purchase_orders;
create trigger trg_purchase_orders_updated_at before update on public.purchase_orders
  for each row execute function public.set_updated_at();

-- purchase_order_items
create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  ingredient_id uuid references public.ingredients(id) on delete set null,
  qty numeric(12,3) not null default 0 check (qty >= 0),
  unit_cost numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_purchase_order_items_updated_at on public.purchase_order_items;
create trigger trg_purchase_order_items_updated_at before update on public.purchase_order_items
  for each row execute function public.set_updated_at();

-- shifts
create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  user_id uuid references public.app_users(id) on delete set null,
  opening_float numeric(12,2) not null default 0,
  expected_cash numeric(12,2),
  counted_cash numeric(12,2),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_shifts_updated_at on public.shifts;
create trigger trg_shifts_updated_at before update on public.shifts
  for each row execute function public.set_updated_at();

-- orders
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  order_number int,
  channel text not null default 'pos' check (channel in ('pos','online','phone','whatsapp')),
  order_type text not null default 'takeaway' check (order_type in ('dine_in','takeaway','delivery')),
  status text not null default 'new' check (status in ('new','accepted','preparing','ready','out_for_delivery','delivered','completed','cancelled')),
  table_id uuid references public.dining_tables(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text,
  customer_phone text,
  driver_id uuid references public.drivers(id) on delete set null,
  zone_id uuid references public.delivery_zones(id) on delete set null,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  service_charge numeric(12,2) not null default 0,
  tax numeric(12,2) not null default 0,
  delivery_fee numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  notes text,
  guest_count int,
  coupon_code text,
  address_text text,
  waiter_id uuid references public.app_users(id) on delete set null,
  cashier_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

-- order_items
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  item_id uuid references public.menu_items(id) on delete set null,
  item_name text not null,
  variant_name text,
  qty numeric(12,3) not null default 1 check (qty > 0),
  unit_price numeric(12,2) not null default 0,
  line_total numeric(12,2) not null default 0,
  station text check (station in ('grill','oven','fryer','cold','drinks')),
  status text not null default 'pending' check (status in ('pending','preparing','ready','served','cancelled')),
  notes text,
  variant_id uuid references public.item_variants(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_order_items_updated_at on public.order_items;
create trigger trg_order_items_updated_at before update on public.order_items
  for each row execute function public.set_updated_at();

-- order_item_modifiers
create table if not exists public.order_item_modifiers (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.order_items(id) on delete cascade,
  name text not null,
  price numeric(12,2) not null default 0,
  qty numeric(12,3) not null default 1 check (qty > 0),
  modifier_id uuid references public.modifiers(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_order_item_modifiers_updated_at on public.order_item_modifiers;
create trigger trg_order_item_modifiers_updated_at before update on public.order_item_modifiers
  for each row execute function public.set_updated_at();

-- payments
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  shift_id uuid references public.shifts(id) on delete set null,
  method text not null default 'cash' check (method in ('cash','instapay','wallet','credit')),
  amount numeric(12,2) not null default 0,
  reference text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

-- deliveries
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  driver_id uuid references public.drivers(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','assigned','out_for_delivery','delivered','failed','returned')),
  cash_to_collect numeric(12,2) not null default 0,
  cash_collected numeric(12,2) not null default 0,
  assigned_at timestamptz,
  delivered_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_deliveries_updated_at on public.deliveries;
create trigger trg_deliveries_updated_at before update on public.deliveries
  for each row execute function public.set_updated_at();

-- reservations
create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  customer_name text not null,
  phone text,
  party_size int not null default 2 check (party_size > 0),
  table_id uuid references public.dining_tables(id) on delete set null,
  reserved_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','confirmed','seated','no_show','cancelled','completed')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_reservations_updated_at on public.reservations;
create trigger trg_reservations_updated_at before update on public.reservations
  for each row execute function public.set_updated_at();

-- waitlist_entries
create table if not exists public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  customer_name text not null,
  phone text,
  party_size int not null default 2 check (party_size > 0),
  status text not null default 'waiting' check (status in ('waiting','seated','cancelled','no_show')),
  quoted_minutes int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_waitlist_entries_updated_at on public.waitlist_entries;
create trigger trg_waitlist_entries_updated_at before update on public.waitlist_entries
  for each row execute function public.set_updated_at();

-- cash_movements
create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts(id) on delete cascade,
  type text not null check (type in ('in','out','expense','drop')),
  amount numeric(12,2) not null default 0,
  reason text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_cash_movements_updated_at on public.cash_movements;
create trigger trg_cash_movements_updated_at before update on public.cash_movements
  for each row execute function public.set_updated_at();

-- coupons
create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  code text not null,
  discount_type text not null default 'percent' check (discount_type in ('percent','fixed','free_delivery')),
  value numeric(12,2) not null default 0,
  min_order numeric(12,2) not null default 0,
  is_active boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  unique (tenant_id, code),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_coupons_updated_at on public.coupons;
create trigger trg_coupons_updated_at before update on public.coupons
  for each row execute function public.set_updated_at();

-- expenses
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  category text,
  amount numeric(12,2) not null default 0,
  note text,
  shift_id uuid references public.shifts(id) on delete set null,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_expenses_updated_at on public.expenses;
create trigger trg_expenses_updated_at before update on public.expenses
  for each row execute function public.set_updated_at();

-- stock_movements
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete cascade,
  type text not null check (type in ('purchase','consumption','waste','adjustment','transfer_in','transfer_out')),
  qty numeric(12,3) not null default 0,
  reason text,
  unit_cost numeric(12,2),
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_stock_movements_updated_at on public.stock_movements;
create trigger trg_stock_movements_updated_at before update on public.stock_movements
  for each row execute function public.set_updated_at();

-- settings
create table if not exists public.settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  tax_rate numeric(6,2) not null default 14,
  service_rate numeric(6,2) not null default 12,
  online_enabled boolean not null default true,
  whatsapp text,
  instapay text,
  wallet_number text,
  printer_width int not null default 80 check (printer_width in (58,80)),
  currency text not null default 'EGP',
  restaurant_name text,
  logo_url text,
  unique (tenant_id, branch_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_settings_updated_at on public.settings;
create trigger trg_settings_updated_at before update on public.settings
  for each row execute function public.set_updated_at();

-- audit_logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete cascade,
  user_id uuid references public.app_users(id) on delete set null,
  action text not null,
  details text,
  branch_id uuid references public.branches(id) on delete set null,
  entity_type text,
  entity_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_audit_logs_updated_at on public.audit_logs;
create trigger trg_audit_logs_updated_at before update on public.audit_logs
  for each row execute function public.set_updated_at();

-- ============================ الفهارس ============================
create index if not exists idx_branches_tenant on public.branches (tenant_id);
create index if not exists idx_app_users_tenant on public.app_users (tenant_id);
create index if not exists idx_app_users_branch on public.app_users (branch_id);
create index if not exists idx_categories_tenant on public.categories (tenant_id);
create index if not exists idx_menu_items_tenant on public.menu_items (tenant_id);
create index if not exists idx_menu_items_category on public.menu_items (category_id);
create index if not exists idx_item_variants_item on public.item_variants (item_id);
create index if not exists idx_modifier_groups_tenant on public.modifier_groups (tenant_id);
create index if not exists idx_modifiers_group on public.modifiers (group_id);
create index if not exists idx_dining_areas_branch on public.dining_areas (branch_id);
create index if not exists idx_dining_tables_branch on public.dining_tables (branch_id);
create index if not exists idx_dining_tables_area on public.dining_tables (area_id);
create index if not exists idx_kitchen_stations_branch on public.kitchen_stations (branch_id);
create index if not exists idx_delivery_zones_branch on public.delivery_zones (branch_id);
create index if not exists idx_drivers_branch on public.drivers (branch_id);
create index if not exists idx_customers_tenant on public.customers (tenant_id);
create index if not exists idx_customers_phone on public.customers (phone);
create index if not exists idx_customer_addresses_customer on public.customer_addresses (customer_id);
create index if not exists idx_customer_addresses_zone on public.customer_addresses (zone_id);
create index if not exists idx_ingredients_tenant on public.ingredients (tenant_id);
create index if not exists idx_recipes_item on public.recipes (item_id);
create index if not exists idx_recipe_lines_recipe on public.recipe_lines (recipe_id);
create index if not exists idx_recipe_lines_ingredient on public.recipe_lines (ingredient_id);
create index if not exists idx_suppliers_tenant on public.suppliers (tenant_id);
create index if not exists idx_purchase_orders_branch on public.purchase_orders (branch_id);
create index if not exists idx_purchase_orders_supplier on public.purchase_orders (supplier_id);
create index if not exists idx_po_items_po on public.purchase_order_items (po_id);
create index if not exists idx_shifts_branch on public.shifts (branch_id);
create index if not exists idx_orders_tenant on public.orders (tenant_id);
create index if not exists idx_orders_branch on public.orders (branch_id);
create index if not exists idx_orders_status_created on public.orders (status, created_at desc);
create index if not exists idx_orders_branch_status_created on public.orders (branch_id, status, created_at desc);
create index if not exists idx_orders_customer on public.orders (customer_id);
create index if not exists idx_orders_table on public.orders (table_id);
create index if not exists idx_orders_driver on public.orders (driver_id);
create index if not exists idx_order_items_order on public.order_items (order_id);
create index if not exists idx_order_items_item on public.order_items (item_id);
create index if not exists idx_oim_order_item on public.order_item_modifiers (order_item_id);
create index if not exists idx_payments_order on public.payments (order_id);
create index if not exists idx_payments_shift on public.payments (shift_id);
create index if not exists idx_payments_created on public.payments (created_at desc);
create index if not exists idx_deliveries_order on public.deliveries (order_id);
create index if not exists idx_deliveries_driver on public.deliveries (driver_id);
create index if not exists idx_reservations_branch on public.reservations (branch_id);
create index if not exists idx_reservations_reserved_at on public.reservations (reserved_at);
create index if not exists idx_waitlist_branch on public.waitlist_entries (branch_id);
create index if not exists idx_cash_movements_shift on public.cash_movements (shift_id);
create index if not exists idx_coupons_tenant on public.coupons (tenant_id);
create index if not exists idx_expenses_branch on public.expenses (branch_id);
create index if not exists idx_expenses_created on public.expenses (created_at desc);
create index if not exists idx_stock_movements_branch on public.stock_movements (branch_id);
create index if not exists idx_stock_movements_ingredient on public.stock_movements (ingredient_id);
create index if not exists idx_settings_tenant on public.settings (tenant_id);
create index if not exists idx_settings_branch on public.settings (branch_id);
create index if not exists idx_audit_logs_tenant on public.audit_logs (tenant_id);
create index if not exists idx_audit_logs_created on public.audit_logs (created_at desc);


-- =====================================================================
-- Row Level Security — وضع تجريبي مؤقت (DEMO ONLY)
-- ⚠️ السياسات دي بتسمح لـ anon و authenticated بالقراءة والكتابة
--    (select/insert/update/delete) على كل الجداول عشان النسخة التجريبية
--    تشتغل فورًا من الواجهة من غير تسجيل دخول Supabase.
-- ⚠️ لازم تتشدد قبل الإنتاج الحقيقي: اربط كل مستخدم بـ tenant_id/branch_id
--    واكتب سياسات منفصلة لكل عملية (select/insert/update/delete) بـ
--    with check تمنع الكتابة في مطعم تاني. لا تستخدم مفاتيح سرية في الواجهة أبدًا.
-- =====================================================================

alter table public.tenants enable row level security;
drop policy if exists demo_all_access on public.tenants;
create policy demo_all_access on public.tenants
  for all to anon, authenticated
  using (true) with check (true);
alter table public.branches enable row level security;
drop policy if exists demo_all_access on public.branches;
create policy demo_all_access on public.branches
  for all to anon, authenticated
  using (true) with check (true);
alter table public.app_users enable row level security;
drop policy if exists demo_all_access on public.app_users;
create policy demo_all_access on public.app_users
  for all to anon, authenticated
  using (true) with check (true);
alter table public.categories enable row level security;
drop policy if exists demo_all_access on public.categories;
create policy demo_all_access on public.categories
  for all to anon, authenticated
  using (true) with check (true);
alter table public.menu_items enable row level security;
drop policy if exists demo_all_access on public.menu_items;
create policy demo_all_access on public.menu_items
  for all to anon, authenticated
  using (true) with check (true);
alter table public.item_variants enable row level security;
drop policy if exists demo_all_access on public.item_variants;
create policy demo_all_access on public.item_variants
  for all to anon, authenticated
  using (true) with check (true);
alter table public.modifier_groups enable row level security;
drop policy if exists demo_all_access on public.modifier_groups;
create policy demo_all_access on public.modifier_groups
  for all to anon, authenticated
  using (true) with check (true);
alter table public.modifiers enable row level security;
drop policy if exists demo_all_access on public.modifiers;
create policy demo_all_access on public.modifiers
  for all to anon, authenticated
  using (true) with check (true);
alter table public.item_modifier_groups enable row level security;
drop policy if exists demo_all_access on public.item_modifier_groups;
create policy demo_all_access on public.item_modifier_groups
  for all to anon, authenticated
  using (true) with check (true);
alter table public.dining_areas enable row level security;
drop policy if exists demo_all_access on public.dining_areas;
create policy demo_all_access on public.dining_areas
  for all to anon, authenticated
  using (true) with check (true);
alter table public.dining_tables enable row level security;
drop policy if exists demo_all_access on public.dining_tables;
create policy demo_all_access on public.dining_tables
  for all to anon, authenticated
  using (true) with check (true);
alter table public.kitchen_stations enable row level security;
drop policy if exists demo_all_access on public.kitchen_stations;
create policy demo_all_access on public.kitchen_stations
  for all to anon, authenticated
  using (true) with check (true);
alter table public.delivery_zones enable row level security;
drop policy if exists demo_all_access on public.delivery_zones;
create policy demo_all_access on public.delivery_zones
  for all to anon, authenticated
  using (true) with check (true);
alter table public.drivers enable row level security;
drop policy if exists demo_all_access on public.drivers;
create policy demo_all_access on public.drivers
  for all to anon, authenticated
  using (true) with check (true);
alter table public.customers enable row level security;
drop policy if exists demo_all_access on public.customers;
create policy demo_all_access on public.customers
  for all to anon, authenticated
  using (true) with check (true);
alter table public.customer_addresses enable row level security;
drop policy if exists demo_all_access on public.customer_addresses;
create policy demo_all_access on public.customer_addresses
  for all to anon, authenticated
  using (true) with check (true);
alter table public.ingredients enable row level security;
drop policy if exists demo_all_access on public.ingredients;
create policy demo_all_access on public.ingredients
  for all to anon, authenticated
  using (true) with check (true);
alter table public.recipes enable row level security;
drop policy if exists demo_all_access on public.recipes;
create policy demo_all_access on public.recipes
  for all to anon, authenticated
  using (true) with check (true);
alter table public.recipe_lines enable row level security;
drop policy if exists demo_all_access on public.recipe_lines;
create policy demo_all_access on public.recipe_lines
  for all to anon, authenticated
  using (true) with check (true);
alter table public.suppliers enable row level security;
drop policy if exists demo_all_access on public.suppliers;
create policy demo_all_access on public.suppliers
  for all to anon, authenticated
  using (true) with check (true);
alter table public.purchase_orders enable row level security;
drop policy if exists demo_all_access on public.purchase_orders;
create policy demo_all_access on public.purchase_orders
  for all to anon, authenticated
  using (true) with check (true);
alter table public.purchase_order_items enable row level security;
drop policy if exists demo_all_access on public.purchase_order_items;
create policy demo_all_access on public.purchase_order_items
  for all to anon, authenticated
  using (true) with check (true);
alter table public.shifts enable row level security;
drop policy if exists demo_all_access on public.shifts;
create policy demo_all_access on public.shifts
  for all to anon, authenticated
  using (true) with check (true);
alter table public.orders enable row level security;
drop policy if exists demo_all_access on public.orders;
create policy demo_all_access on public.orders
  for all to anon, authenticated
  using (true) with check (true);
alter table public.order_items enable row level security;
drop policy if exists demo_all_access on public.order_items;
create policy demo_all_access on public.order_items
  for all to anon, authenticated
  using (true) with check (true);
alter table public.order_item_modifiers enable row level security;
drop policy if exists demo_all_access on public.order_item_modifiers;
create policy demo_all_access on public.order_item_modifiers
  for all to anon, authenticated
  using (true) with check (true);
alter table public.payments enable row level security;
drop policy if exists demo_all_access on public.payments;
create policy demo_all_access on public.payments
  for all to anon, authenticated
  using (true) with check (true);
alter table public.deliveries enable row level security;
drop policy if exists demo_all_access on public.deliveries;
create policy demo_all_access on public.deliveries
  for all to anon, authenticated
  using (true) with check (true);
alter table public.reservations enable row level security;
drop policy if exists demo_all_access on public.reservations;
create policy demo_all_access on public.reservations
  for all to anon, authenticated
  using (true) with check (true);
alter table public.waitlist_entries enable row level security;
drop policy if exists demo_all_access on public.waitlist_entries;
create policy demo_all_access on public.waitlist_entries
  for all to anon, authenticated
  using (true) with check (true);
alter table public.cash_movements enable row level security;
drop policy if exists demo_all_access on public.cash_movements;
create policy demo_all_access on public.cash_movements
  for all to anon, authenticated
  using (true) with check (true);
alter table public.coupons enable row level security;
drop policy if exists demo_all_access on public.coupons;
create policy demo_all_access on public.coupons
  for all to anon, authenticated
  using (true) with check (true);
alter table public.expenses enable row level security;
drop policy if exists demo_all_access on public.expenses;
create policy demo_all_access on public.expenses
  for all to anon, authenticated
  using (true) with check (true);
alter table public.stock_movements enable row level security;
drop policy if exists demo_all_access on public.stock_movements;
create policy demo_all_access on public.stock_movements
  for all to anon, authenticated
  using (true) with check (true);
alter table public.settings enable row level security;
drop policy if exists demo_all_access on public.settings;
create policy demo_all_access on public.settings
  for all to anon, authenticated
  using (true) with check (true);
alter table public.audit_logs enable row level security;
drop policy if exists demo_all_access on public.audit_logs;
create policy demo_all_access on public.audit_logs
  for all to anon, authenticated
  using (true) with check (true);

-- نهاية schema.sql — شغّل seed.sql بعده لزرع البيانات التجريبية.
