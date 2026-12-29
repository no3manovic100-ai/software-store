-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-29-phase3.sql
-- دفعة v2026-12-29.11: عروض وكومبو، تقسيم فاتورة، نقل/دمج طاولات،
-- تقييمات عملاء، حملات واتساب، تكاملات، أسعار فروع، دفعات مخزون
-- بتواريخ انتهاء، طابور طباعة، أعضاء مطعم (ربط Supabase Auth)، مفضلة.
-- 15 جدولًا جديدًا — الإجمالي بعدها 62 جدولًا (36 أساسي + 11 phase2 + 15).
--
-- طريقة التشغيل: الصق الملف كله في Supabase SQL Editor (مشروع
-- "Restaurant pos") وشغّله مرة واحدة. الملف idempotent: إعادة تشغيله
-- لا تكسر ولا تكرر البيانات (create if not exists + on conflict do nothing).
-- الأفضل تشغيله بعد rls-hardening.sql حتى تُركَّب حرّاس منع العمليات
-- الجماعية (guard_row_cap) على الجداول الجديدة؛ وإن شُغّل قبله، أعد
-- تشغيله بعده مرة واحدة لتركيب الحرّاس — إعادة التشغيل آمنة.
--
-- RLS هنا بنفس نمط rls-hardening الحالي: سياسات منفصلة لكل عملية
-- (rls_select/insert/update/delete) لدورَي anon و authenticated حتى
-- يشتغل السيستم الحالي كما هو دون Auth، مع منع الحذف/التعديل الجماعي
-- (>5 صفوف) والإضافة الجماعية (>100 صف) عبر guard_row_cap إن وُجد،
-- ومنع نقل الصفوف بين المطاعم/الفروع بالتعديل عبر guard_immutable.
-- جدولا table_transfers (سجل تدقيق) بلا تعديل ولا حذف من المتصفح،
-- و integration_settings بلا حذف (يُعطَّل بـ is_enabled بدل الحذف)،
-- و customer_favorites بلا تعديل (إضافة/حذف فقط).
-- العزل الحقيقي بين المطاعم بـ Supabase Auth في ملف منفصل:
-- auth-lockdown.sql — لا يُنفَّذ إلا بعد إنشاء Auth users وربطهم في
-- tenant_members وتعديل الواجهة لتسجيل الدخول بـ Auth (تعليمات كاملة
-- في رأس ذلك الملف). لا تشغّله الآن.
--
-- بيانات تجريبية «مطعم سفرة»: معرفات الصفوف الجديدة بأسلوب sid() في
-- الواجهة بدءًا من sid(1300) أي 00000000-0000-4000-8000-0000000013xx.
-- المطعم والفرع وباقي الكيانات المرتبطة تُحلّ بـ select من بيانات
-- demo الموجودة فعلًا على السيرفر (tenants code='demo' وأول فرع له،
-- والأصناف/التصنيفات/العملاء بالاسم/الترتيب) بدل IDs ثابتة، حتى
-- يشتغل الزرع على أي بيئة. على السيرفر الحي حاليًا المطعم
-- 10000001-0000-4000-8000-000000000001 والفرع
-- 10000002-0000-4000-8000-000000000001 «فرع مدينة نصر» من seed.sql
-- الأصلي، بينما sid(1)/sid(2) هي معرفات بيانات الواجهة المحلية فقط. إن لم يوجد مطعم demo، تُنشأ
-- الجداول فقط ويُتخطى الزرع بهدوء.
-- لا فاتورة إلكترونية ولا بوابة كارت ولا محاسبة كاملة — خارج النطاق.
-- =====================================================================

begin;

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

-- ---------- العروض ----------
-- days_of_week: أرقام مفصولة بفواصل بترقيم JavaScript getDay
-- (0=الأحد ... 6=السبت)، و null = كل الأيام. start_time/end_time
-- نافذة يومية اختيارية (null = طوال اليوم).
create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  name text not null,
  description text,
  discount_type text not null default 'percent'
    check (discount_type in ('percent','fixed','buy_x_get_y','free_delivery')),
  value numeric(12,2) not null default 0 check (value >= 0),
  min_order numeric(12,2) not null default 0 check (min_order >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  days_of_week text,
  start_time time,
  end_time time,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  check (discount_type <> 'percent' or value <= 100),
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);

-- أصناف/تصنيفات العرض: سطر الشراء (is_free=false) وسطر الهدية
-- (is_free=true) في عروض اشتري وخد، أو نطاق الخصم (تصنيف المشويات).
create table if not exists public.offer_items (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.offers(id) on delete cascade,
  item_id uuid references public.menu_items(id) on delete cascade,
  category_id uuid references public.categories(id) on delete cascade,
  qty_required numeric(12,3) not null default 1 check (qty_required > 0),
  is_free boolean not null default false,
  check (item_id is not null or category_id is not null)
);

-- ---------- الكومبو (وجبات مجمعة بسعر واحد) ----------
create table if not exists public.combos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  name text not null,
  description text,
  price numeric(12,2) not null default 0 check (price >= 0),
  station text check (station in ('grill','oven','fryer','cold','drinks')),
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.combo_items (
  id uuid primary key default gen_random_uuid(),
  combo_id uuid not null references public.combos(id) on delete cascade,
  item_id uuid not null references public.menu_items(id) on delete cascade,
  variant_name text,
  qty numeric(12,3) not null default 1 check (qty > 0),
  price_delta numeric(12,2) not null default 0
);

-- ---------- تقسيم الفاتورة ----------
-- items: بنود الجزء عند split_type='items' بصيغة
-- [{"order_item_id":"...","item_name":"...","qty":1,"amount":0}]
create table if not exists public.bill_splits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  label text,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0),
  status text not null default 'open'
    check (status in ('open','paid','cancelled')),
  split_type text not null default 'equal'
    check (split_type in ('equal','items','amount')),
  items jsonb not null default '[]'::jsonb,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

-- ---------- نقل / دمج / تقسيم الطاولات (سجل تدقيق) ----------
create table if not exists public.table_transfers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  from_table_id uuid references public.dining_tables(id) on delete set null,
  to_table_id uuid references public.dining_tables(id) on delete set null,
  transfer_type text not null default 'move'
    check (transfer_type in ('move','merge','split')),
  merged_order_id uuid references public.orders(id) on delete set null,
  note text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (from_table_id is null or to_table_id is null
         or from_table_id <> to_table_id)
);

-- ---------- تقييمات العملاء ----------
create table if not exists public.customer_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  customer_name text,
  customer_phone text,
  rating int not null check (rating between 1 and 5),
  comment text,
  status text not null default 'pending'
    check (status in ('pending','approved','hidden')),
  reply text,
  created_at timestamptz not null default now()
);

-- ---------- حملات واتساب ----------
create table if not exists public.whatsapp_campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  name text not null,
  message text,
  audience text not null default 'all_customers',
  status text not null default 'draft'
    check (status in ('draft','queued','sending','sent','failed')),
  scheduled_at timestamptz,
  sent_count int not null default 0 check (sent_count >= 0),
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null
    references public.whatsapp_campaigns(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  phone text not null,
  status text not null default 'queued'
    check (status in ('queued','sent','delivered','failed')),
  sent_at timestamptz,
  error text
);

-- ---------- إعدادات التكاملات ----------
-- settings بلا أسرار: مفاتيح API الحقيقية لا تُحفظ هنا (تُقرأ من
-- المتصفح) — فقط معرفات متجر/قالب وخيارات تشغيل. الأسرار في
-- Edge Functions / متغيرات بيئة السيرفر عند تفعيل أي تكامل فعليًا.
create table if not exists public.integration_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  provider text not null
    check (provider in ('talabat','elmenus','whatsapp_business','silent_print')),
  is_enabled boolean not null default false,
  settings jsonb not null default '{}'::jsonb,
  last_sync_at timestamptz,
  status text not null default 'disabled',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, branch_id, provider)
);
drop trigger if exists trg_integration_settings_updated_at
  on public.integration_settings;
create trigger trg_integration_settings_updated_at
  before update on public.integration_settings
  for each row execute function public.set_updated_at();

-- ---------- أسعار وتوفر الأصناف لكل فرع (تجاوز سعر المنيو) ----------
create table if not exists public.branch_item_prices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  item_id uuid not null references public.menu_items(id) on delete cascade,
  price numeric(12,2) not null default 0 check (price >= 0),
  is_available boolean not null default true,
  unique (branch_id, item_id)
);

-- ---------- دفعات المخزون (صلاحية وانتهاء) ----------
create table if not exists public.ingredient_batches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  ingredient_id uuid not null
    references public.ingredients(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  batch_code text,
  qty_remaining numeric(12,3) not null default 0 check (qty_remaining >= 0),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  expiry_date date,
  received_at timestamptz not null default now()
);

-- ---------- طابور الطباعة (طباعة صامتة / إعادة طباعة) ----------
-- payload: بيانات المهمة كما سترسل للطابعة
-- {"paper_width":80,"copies":1,"order_number":1001,...}
create table if not exists public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  job_type text not null default 'receipt'
    check (job_type in ('receipt','kitchen','label')),
  printer_name text,
  status text not null default 'queued'
    check (status in ('queued','printed','failed')),
  payload jsonb not null default '{}'::jsonb,
  attempts int not null default 0 check (attempts >= 0),
  created_at timestamptz not null default now(),
  printed_at timestamptz,
  error text
);

-- ---------- أعضاء المطعم (ربط Supabase Auth بالمطعم) ----------
-- auth_user_id هو auth.users.id لمستخدم Supabase Auth. بلا مفتاح
-- خارجي عمدًا حتى يمكن تجهيز الصف قبل إنشاء حساب Auth وزرع صف
-- تجريبي غير مفعّل. العزل الفعلي بهذا الجدول في auth-lockdown.sql.
create table if not exists public.tenant_members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete set null,
  app_user_id uuid references public.app_users(id) on delete set null,
  auth_user_id uuid not null,
  email text,
  role text not null default 'admin'
    check (role in ('admin','cashier','waiter','kitchen','driver')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (auth_user_id, tenant_id)
);

-- ---------- أصناف العميل المفضلة ----------
create table if not exists public.customer_favorites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  item_id uuid not null references public.menu_items(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (customer_id, item_id)
);

-- ---------- توسيعات على جداول موجودة ----------
-- وصفة فرعية داخل وصفة (مثل صوص/تتبيلة) + نسبة هالك لكل سطر.
-- ingredient_id كان NOT NULL: يُخفَّف حتى يصلح السطر بمكوّن أو
-- بوصفة فرعية، مع قيد يمنع سطرًا فارغًا من الاثنين.
alter table public.recipe_lines
  add column if not exists sub_recipe_id uuid references public.recipes(id);
alter table public.recipe_lines
  add column if not exists waste_percent numeric(6,2) not null default 0
  check (waste_percent >= 0 and waste_percent <= 100);
alter table public.recipe_lines alter column ingredient_id drop not null;
do $$
begin
  alter table public.recipe_lines
    add constraint recipe_lines_ingredient_or_sub_recipe_check
    check (ingredient_id is not null or sub_recipe_id is not null);
exception when duplicate_object then null;
end $$;

-- مسببات حساسية ومدة صلاحية افتراضية للمكوّن.
alter table public.ingredients add column if not exists allergens text;
alter table public.ingredients
  add column if not exists shelf_life_days int
  check (shelf_life_days is null or shelf_life_days > 0);

-- كود الفرع ومواعيد العمل (is_active موجود أصلًا في branches).
alter table public.branches add column if not exists code text;
alter table public.branches
  add column if not exists is_active boolean not null default true;
alter table public.branches add column if not exists opening_time time;
alter table public.branches add column if not exists closing_time time;
create unique index if not exists idx_branches_tenant_code
  on public.branches (tenant_id, code) where code is not null;

-- ---------- فهارس ----------
create index if not exists idx_offers_tenant on public.offers (tenant_id, is_active, sort_order);
create index if not exists idx_offers_branch on public.offers (branch_id);
create index if not exists idx_offer_items_offer on public.offer_items (offer_id);
create index if not exists idx_offer_items_item on public.offer_items (item_id);
create index if not exists idx_offer_items_category on public.offer_items (category_id);
create index if not exists idx_combos_tenant on public.combos (tenant_id, is_active, sort_order);
create index if not exists idx_combos_branch on public.combos (branch_id);
create index if not exists idx_combo_items_combo on public.combo_items (combo_id);
create index if not exists idx_combo_items_item on public.combo_items (item_id);
create index if not exists idx_bill_splits_order on public.bill_splits (order_id, created_at);
create index if not exists idx_bill_splits_tenant on public.bill_splits (tenant_id, status);
create index if not exists idx_table_transfers_order on public.table_transfers (order_id, created_at desc);
create index if not exists idx_table_transfers_tenant on public.table_transfers (tenant_id, created_at desc);
create index if not exists idx_customer_reviews_tenant on public.customer_reviews (tenant_id, status, created_at desc);
create index if not exists idx_customer_reviews_customer on public.customer_reviews (customer_id);
create index if not exists idx_customer_reviews_order on public.customer_reviews (order_id);
create index if not exists idx_whatsapp_campaigns_tenant on public.whatsapp_campaigns (tenant_id, status, created_at desc);
create index if not exists idx_campaign_recipients_campaign on public.campaign_recipients (campaign_id, status);
create index if not exists idx_campaign_recipients_customer on public.campaign_recipients (customer_id);
create index if not exists idx_integration_settings_tenant on public.integration_settings (tenant_id, provider);
create index if not exists idx_branch_item_prices_branch on public.branch_item_prices (branch_id);
create index if not exists idx_branch_item_prices_item on public.branch_item_prices (item_id);
create index if not exists idx_ingredient_batches_ingredient on public.ingredient_batches (ingredient_id, expiry_date);
create index if not exists idx_ingredient_batches_tenant_expiry on public.ingredient_batches (tenant_id, expiry_date);
create index if not exists idx_ingredient_batches_supplier on public.ingredient_batches (supplier_id);
create index if not exists idx_print_jobs_queue on public.print_jobs (tenant_id, status, created_at);
create index if not exists idx_print_jobs_order on public.print_jobs (order_id);
create index if not exists idx_tenant_members_tenant on public.tenant_members (tenant_id, is_active);
create index if not exists idx_tenant_members_auth on public.tenant_members (auth_user_id, is_active);
create index if not exists idx_customer_favorites_customer on public.customer_favorites (customer_id);
create index if not exists idx_customer_favorites_tenant on public.customer_favorites (tenant_id);
create index if not exists idx_recipe_lines_sub_recipe on public.recipe_lines (sub_recipe_id);

-- ---------- RLS بنفس نمط rls-hardening الحالي ----------
-- select/insert: كل الجداول الـ15 (الواجهة تجلبها وتكتبها).
-- update: الكل عدا table_transfers و customer_favorites.
-- delete: الكل عدا table_transfers و integration_settings.
-- authenticated = نفس anon مؤقتًا حتى تنفيذ auth-lockdown.sql.
do $$
declare
  t text;
  all_tables text[] := array[
    'offers','offer_items','combos','combo_items','bill_splits',
    'table_transfers','customer_reviews','whatsapp_campaigns',
    'campaign_recipients','integration_settings','branch_item_prices',
    'ingredient_batches','print_jobs','tenant_members',
    'customer_favorites'];
  update_tables text[] := array[
    'offers','offer_items','combos','combo_items','bill_splits',
    'customer_reviews','whatsapp_campaigns','campaign_recipients',
    'integration_settings','branch_item_prices','ingredient_batches',
    'print_jobs','tenant_members'];
  delete_tables text[] := array[
    'offers','offer_items','combos','combo_items','bill_splits',
    'customer_reviews','whatsapp_campaigns','campaign_recipients',
    'branch_item_prices','ingredient_batches','print_jobs',
    'tenant_members','customer_favorites'];
  has_cap boolean := to_regprocedure('public.guard_row_cap()') is not null;
  has_imm boolean := to_regprocedure('public.guard_immutable()') is not null;
  r record;
begin
  foreach t in array all_tables loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists demo_all_access on public.%I', t);
    execute format('drop policy if exists rls_select on public.%I', t);
    execute format('drop policy if exists rls_insert on public.%I', t);
    execute format('drop policy if exists rls_update on public.%I', t);
    execute format('drop policy if exists rls_delete on public.%I', t);
    execute format(
      'revoke all on table public.%I from public, anon, authenticated', t);
    execute format(
      'grant select, insert on table public.%I to anon, authenticated', t);
    execute format(
      'create policy rls_select on public.%I '
      'for select to anon, authenticated using (true)', t);
    execute format(
      'create policy rls_insert on public.%I '
      'for insert to anon, authenticated with check (true)', t);
    if has_cap then
      execute format('drop trigger if exists guard_cap_insert on public.%I', t);
      execute format(
        'create trigger guard_cap_insert before insert on public.%I '
        'for each row execute function public.guard_row_cap(''100'')', t);
    end if;
    if t = any (update_tables) then
      execute format(
        'grant update on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_update on public.%I '
        'for update to anon, authenticated using (true) with check (true)', t);
      if has_cap then
        execute format('drop trigger if exists guard_cap_update on public.%I', t);
        execute format(
          'create trigger guard_cap_update before update on public.%I '
          'for each row execute function public.guard_row_cap(''5'')', t);
      end if;
    end if;
    if t = any (delete_tables) then
      execute format(
        'grant delete on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_delete on public.%I '
        'for delete to anon, authenticated using (true)', t);
      if has_cap then
        execute format('drop trigger if exists guard_cap_delete on public.%I', t);
        execute format(
          'create trigger guard_cap_delete before delete on public.%I '
          'for each row execute function public.guard_row_cap(''5'')', t);
      end if;
    end if;
  end loop;

  -- أعمدة هوية ثابتة بالتعديل (لا نقل صف لمطعم/فرع/أب آخر)
  if has_imm then
    for r in
      select * from (values
        ('offers','tenant_id'),
        ('offer_items','offer_id'),
        ('combos','tenant_id'),
        ('combo_items','combo_id'),
        ('bill_splits','tenant_id,branch_id,order_id'),
        ('customer_reviews','tenant_id,customer_id,order_id'),
        ('whatsapp_campaigns','tenant_id'),
        ('campaign_recipients','campaign_id'),
        ('integration_settings','tenant_id,branch_id,provider'),
        ('branch_item_prices','branch_id,item_id'),
        ('ingredient_batches','tenant_id,branch_id,ingredient_id'),
        ('print_jobs','tenant_id,branch_id,order_id'),
        ('tenant_members','tenant_id,auth_user_id')
      ) as v(tbl, cols)
    loop
      execute format('drop trigger if exists guard_immutable on public.%I',
                     r.tbl);
      execute format(
        'create trigger guard_immutable before update on public.%I '
        'for each row execute function public.guard_immutable(%s)',
        r.tbl,
        (select string_agg(quote_literal(c), ',')
         from unnest(string_to_array(r.cols, ',')) as c));
    end loop;
  end if;
end $$;

-- تعديل الفرع (كود/مواعيد/تفعيل) وتعديل سطر الوصفة (وصفة فرعية/هالك)
-- لم يكونا مسموحين في rls-hardening (branches و recipe_lines بلا
-- update) — يُفتحان هنا بنفس النمط حتى تشتغل شاشات phase3. إن لم
-- يُنفَّذ rls-hardening أصلًا فالسياسة الإضافية بلا ضرر.
do $$
declare
  has_cap boolean := to_regprocedure('public.guard_row_cap()') is not null;
  has_imm boolean := to_regprocedure('public.guard_immutable()') is not null;
begin
  alter table public.branches enable row level security;
  drop policy if exists rls_update on public.branches;
  grant update on public.branches to anon, authenticated;
  create policy rls_update on public.branches
    for update to anon, authenticated using (true) with check (true);

  alter table public.recipe_lines enable row level security;
  drop policy if exists rls_update on public.recipe_lines;
  grant update on public.recipe_lines to anon, authenticated;
  create policy rls_update on public.recipe_lines
    for update to anon, authenticated using (true) with check (true);

  if has_cap then
    drop trigger if exists guard_cap_update on public.branches;
    create trigger guard_cap_update before update on public.branches
      for each row execute function public.guard_row_cap('5');
    drop trigger if exists guard_cap_update on public.recipe_lines;
    create trigger guard_cap_update before update on public.recipe_lines
      for each row execute function public.guard_row_cap('5');
  end if;
  if has_imm then
    drop trigger if exists guard_immutable on public.branches;
    create trigger guard_immutable before update on public.branches
      for each row execute function public.guard_immutable('tenant_id');
    drop trigger if exists guard_immutable on public.recipe_lines;
    create trigger guard_immutable before update on public.recipe_lines
      for each row execute function public.guard_immutable('recipe_id');
  end if;
end $$;

-- ---------- بيانات تجريبية «مطعم سفرة» (sid من 1300) ----------
-- تُحلّ الكيانات المرتبطة من بيانات demo الموجودة (انظر رأس الملف).
-- كل إدخال on conflict do nothing: إعادة التشغيل لا تكرر شيئًا.
do $$
declare
  v_tenant uuid;
  v_branch uuid;
  v_admin uuid;
  v_cashier uuid;
  v_cat_grill uuid;
  v_item_grill uuid;
  v_item_pizza uuid;
  v_item_fries uuid;
  v_item_burger uuid;
  v_item_salad uuid;
  v_item_drink uuid;
  v_price_pizza numeric;
  v_price_burger numeric;
  v_price_fries numeric;
  v_cust1 uuid; v_cust1_name text; v_cust1_phone text;
  v_cust2 uuid; v_cust2_name text; v_cust2_phone text;
  v_cust3 uuid; v_cust3_phone text;
  v_order uuid;
  v_order_total numeric;
  v_table1 uuid;
  v_table2 uuid;
  v_supplier uuid;
  v_ing_meat uuid;  v_cost_meat numeric;
  v_ing_chicken uuid; v_cost_chicken numeric;
  v_ing_cheese uuid;  v_cost_cheese numeric;
  v_ing_veg uuid;     v_cost_veg numeric;
begin
  select id into v_tenant from public.tenants
   where code = 'demo'
   order by (id = '00000000-0000-4000-8000-000000000001'::uuid) desc,
            created_at
   limit 1;
  if v_tenant is null then
    raise notice 'phase3 seed: لا يوجد مطعم demo — تُرك الزرع';
    return;
  end if;

  select id into v_branch from public.branches
   where tenant_id = v_tenant
   order by (id = '00000000-0000-4000-8000-000000000002'::uuid) desc,
            created_at
   limit 1;

  select id into v_admin from public.app_users
   where tenant_id = v_tenant and role = 'admin'
   order by created_at limit 1;
  select id into v_cashier from public.app_users
   where tenant_id = v_tenant and role = 'cashier'
   order by created_at limit 1;
  v_cashier := coalesce(v_cashier, v_admin);

  select id into v_cat_grill from public.categories
   where tenant_id = v_tenant and name like '%مشويات%'
   order by sort_order limit 1;

  select id into v_item_grill from public.menu_items
   where tenant_id = v_tenant
     and (category_id = v_cat_grill or name like '%كباب%' or name like '%مشوي%')
   order by sort_order limit 1;
  select id, price into v_item_pizza, v_price_pizza from public.menu_items
   where tenant_id = v_tenant and name like 'بيتزا%'
   order by sort_order limit 1;
  select id, price into v_item_fries, v_price_fries from public.menu_items
   where tenant_id = v_tenant and name like 'بطاطس%'
   order by sort_order limit 1;
  select id, price into v_item_burger, v_price_burger from public.menu_items
   where tenant_id = v_tenant and name like '%برجر%'
   order by sort_order limit 1;
  select id into v_item_salad from public.menu_items
   where tenant_id = v_tenant and name like '%سلطة%'
   order by sort_order limit 1;
  select id into v_item_drink from public.menu_items
   where tenant_id = v_tenant
     and (name like '%ليمون%' or name like '%عصير%' or station = 'drinks')
   order by sort_order limit 1;
  -- بدائل حتى لا يفشل الزرع إن اختلفت أسماء الأصناف على السيرفر
  if v_item_grill is null then
    select id into v_item_grill from public.menu_items
     where tenant_id = v_tenant
     order by sort_order limit 1;
  end if;
  v_item_pizza  := coalesce(v_item_pizza, v_item_grill);
  v_item_fries  := coalesce(v_item_fries, v_item_grill);
  v_item_burger := coalesce(v_item_burger, v_item_grill);
  v_item_salad  := coalesce(v_item_salad, v_item_grill);
  v_item_drink  := coalesce(v_item_drink, v_item_grill);

  select id, name, phone into v_cust1, v_cust1_name, v_cust1_phone
    from public.customers where tenant_id = v_tenant
   order by created_at limit 1;
  select id, name, phone into v_cust2, v_cust2_name, v_cust2_phone
    from public.customers where tenant_id = v_tenant and id <> v_cust1
   order by created_at limit 1;
  select id, phone into v_cust3, v_cust3_phone
    from public.customers
   where tenant_id = v_tenant and id not in (v_cust1, v_cust2)
   order by created_at limit 1;

  select id, total into v_order, v_order_total from public.orders
   where tenant_id = v_tenant
   order by (order_type = 'dine_in') desc, created_at desc limit 1;

  select id into v_table1 from public.dining_tables
   where branch_id = v_branch order by sort_order limit 1;
  select id into v_table2 from public.dining_tables
   where branch_id = v_branch and id <> v_table1
   order by sort_order limit 1;

  select id into v_supplier from public.suppliers
   where tenant_id = v_tenant order by created_at limit 1;
  select id, cost_per_unit into v_ing_meat, v_cost_meat
    from public.ingredients
   where tenant_id = v_tenant and name like '%لحمة%'
   order by created_at limit 1;
  select id, cost_per_unit into v_ing_chicken, v_cost_chicken
    from public.ingredients
   where tenant_id = v_tenant
     and (name like '%فراخ%' or name like '%صدور%')
   order by created_at limit 1;
  select id, cost_per_unit into v_ing_cheese, v_cost_cheese
    from public.ingredients
   where tenant_id = v_tenant and name like '%موزاريلا%'
   order by created_at limit 1;
  select id, cost_per_unit into v_ing_veg, v_cost_veg
    from public.ingredients
   where tenant_id = v_tenant
     and (name like '%طماطم%' or name like '%بطاطس%')
   order by created_at limit 1;
  if v_ing_meat is null then
    select id, cost_per_unit into v_ing_meat, v_cost_meat
      from public.ingredients
     where tenant_id = v_tenant
     order by created_at limit 1;
  end if;
  v_ing_chicken := coalesce(v_ing_chicken, v_ing_meat);
  v_ing_cheese  := coalesce(v_ing_cheese, v_ing_meat);
  v_ing_veg     := coalesce(v_ing_veg, v_ing_meat);

  -- كود ومواعيد الفرع الرئيسي (فقط إن لم تُضبط من قبل)
  if v_branch is not null then
    update public.branches
       set code = coalesce(code, 'main'),
           opening_time = coalesce(opening_time, time '11:00'),
           closing_time = coalesce(closing_time, time '02:00')
     where id = v_branch;
  end if;

  -- حساسية وصلاحية لبعض المكونات (فقط إن لم تُضبط من قبل)
  update public.ingredients
     set allergens = coalesce(allergens, 'ألبان'),
         shelf_life_days = coalesce(shelf_life_days, 14)
   where id = v_ing_cheese;
  update public.ingredients
     set shelf_life_days = coalesce(shelf_life_days, 3)
   where id in (v_ing_meat, v_ing_chicken);

  -- العروض: خصم مشويات خميس وجمعة، بيتزا+بطاطس مجانًا، توصيل مجاني
  insert into public.offers
    (id, tenant_id, branch_id, name, description, discount_type, value,
     min_order, starts_at, ends_at, days_of_week, start_time, end_time,
     is_active, sort_order)
  values
    ('00000000-0000-4000-8000-000000001301', v_tenant, v_branch,
     'خصم 20% على المشويات', 'كل خميس وجمعة من 12 الظهر لحد 11 بالليل على قسم المشويات',
     'percent', 20, 0, now() - interval '1 day', now() + interval '60 days',
     '4,5', time '12:00', time '23:00', true, 1),
    ('00000000-0000-4000-8000-000000001302', v_tenant, v_branch,
     'اشتري بيتزا وخد بطاطس مجانًا', 'مع أي بيتزا، بطاطس محمرة هدية من سفرة',
     'buy_x_get_y', 1, 0, now() - interval '1 day', now() + interval '30 days',
     null, null, null, true, 2),
    ('00000000-0000-4000-8000-000000001303', v_tenant, v_branch,
     'توصيل مجاني فوق 300 جنيه', 'اطلب بـ300 جنيه أو أكتر والتوصيل علينا',
     'free_delivery', 0, 300, now() - interval '1 day', now() + interval '30 days',
     null, null, null, true, 3)
  on conflict do nothing;

  if v_item_grill is not null then
  insert into public.offer_items (id, offer_id, item_id, category_id, qty_required, is_free)
  values
    ('00000000-0000-4000-8000-000000001311',
     '00000000-0000-4000-8000-000000001301',
     case when v_cat_grill is null then v_item_grill end, v_cat_grill, 1, false),
    ('00000000-0000-4000-8000-000000001312',
     '00000000-0000-4000-8000-000000001302', v_item_pizza, null, 1, false),
    ('00000000-0000-4000-8000-000000001313',
     '00000000-0000-4000-8000-000000001302', v_item_fries, null, 1, true)
  on conflict do nothing;

  -- الكومبو
  insert into public.combos
    (id, tenant_id, branch_id, name, description, price, station,
     is_active, sort_order)
  values
    ('00000000-0000-4000-8000-000000001321', v_tenant, v_branch,
     'كومبو عائلي', 'مشويات وبيتزا وبطاطس وسلطة ومشروبات — يكفي 4 أفراد',
     899, 'grill', true, 1),
    ('00000000-0000-4000-8000-000000001322', v_tenant, v_branch,
     'كومبو برجر', 'برجر لحمة بلدي وبطاطس محمرة ومشروب',
     199, 'grill', true, 2)
  on conflict do nothing;

  insert into public.combo_items (id, combo_id, item_id, variant_name, qty, price_delta)
  values
    ('00000000-0000-4000-8000-000000001331',
     '00000000-0000-4000-8000-000000001321', v_item_grill, null, 1, 0),
    ('00000000-0000-4000-8000-000000001332',
     '00000000-0000-4000-8000-000000001321', v_item_pizza, 'كبيرة', 1, 0),
    ('00000000-0000-4000-8000-000000001333',
     '00000000-0000-4000-8000-000000001321', v_item_fries, null, 2, 0),
    ('00000000-0000-4000-8000-000000001334',
     '00000000-0000-4000-8000-000000001321', v_item_salad, null, 2, 0),
    ('00000000-0000-4000-8000-000000001335',
     '00000000-0000-4000-8000-000000001321', v_item_drink, null, 4, 0),
    ('00000000-0000-4000-8000-000000001336',
     '00000000-0000-4000-8000-000000001322', v_item_burger, null, 1, 0),
    ('00000000-0000-4000-8000-000000001337',
     '00000000-0000-4000-8000-000000001322', v_item_fries, null, 1, 0),
    ('00000000-0000-4000-8000-000000001338',
     '00000000-0000-4000-8000-000000001322', v_item_drink, null, 1, 0)
  on conflict do nothing;

  end if;

  -- تقسيم فاتورة ونقل طاولة على طلب تجريبي موجود
  if v_order is not null then
    insert into public.bill_splits
      (id, tenant_id, branch_id, order_id, label, amount, paid_amount,
       status, split_type, items, created_by, paid_at)
    values
      ('00000000-0000-4000-8000-000000001341', v_tenant, v_branch, v_order,
       'الجزء الأول — نص الفاتورة', round(coalesce(v_order_total,0) / 2, 2),
       round(coalesce(v_order_total,0) / 2, 2), 'paid', 'equal',
       '[]'::jsonb, v_cashier, now() - interval '20 minutes'),
      ('00000000-0000-4000-8000-000000001342', v_tenant, v_branch, v_order,
       'الجزء الثاني — نص الفاتورة',
       coalesce(v_order_total,0) - round(coalesce(v_order_total,0) / 2, 2),
       0, 'open', 'equal', '[]'::jsonb, v_cashier, null)
    on conflict do nothing;

    if v_table1 is not null and v_table2 is not null then
      insert into public.table_transfers
        (id, tenant_id, branch_id, order_id, from_table_id, to_table_id,
         transfer_type, merged_order_id, note, user_id, created_at)
      values
        ('00000000-0000-4000-8000-000000001345', v_tenant, v_branch, v_order,
         v_table1, v_table2, 'move', null,
         'العميل طلب قعدة أهدى بعيد عن الباب', v_cashier,
         now() - interval '35 minutes')
      on conflict do nothing;
    end if;

    insert into public.print_jobs
      (id, tenant_id, branch_id, order_id, job_type, printer_name, status,
       payload, attempts, created_at, printed_at, error)
    values
      ('00000000-0000-4000-8000-000000001401', v_tenant, v_branch, v_order,
       'receipt', 'طابعة الكاشير', 'printed',
       jsonb_build_object('paper_width', 80, 'copies', 1, 'order_id', v_order),
       1, now() - interval '18 minutes', now() - interval '18 minutes', null),
      ('00000000-0000-4000-8000-000000001402', v_tenant, v_branch, v_order,
       'kitchen', 'طابعة المشويات', 'queued',
       jsonb_build_object('paper_width', 80, 'copies', 1, 'station', 'grill',
                          'order_id', v_order),
       0, now() - interval '2 minutes', null, null)
    on conflict do nothing;
  end if;

  -- تقييمات عملاء
  insert into public.customer_reviews
    (id, tenant_id, branch_id, customer_id, order_id, customer_name,
     customer_phone, rating, comment, status, reply, created_at)
  values
    ('00000000-0000-4000-8000-000000001351', v_tenant, v_branch, v_cust1,
     v_order, coalesce(v_cust1_name, 'عميل سفرة'), v_cust1_phone, 5,
     'المشويات تحفة والتوصيل وصل سخن وفي معاده، تجربة ممتازة',
     'approved', 'شكرًا لذوقك، نورتنا دايمًا في سفرة',
     now() - interval '1 day'),
    ('00000000-0000-4000-8000-000000001352', v_tenant, v_branch, v_cust2,
     null, coalesce(v_cust2_name, 'عميل سفرة'), v_cust2_phone, 4,
     'الأكل حلو جدًا بس الطلب اتأخر شوية وقت الذروة',
     'approved', 'حقك علينا، بنظبط وقت التحضير وقت الذروة',
     now() - interval '2 days'),
    ('00000000-0000-4000-8000-000000001353', v_tenant, v_branch, v_cust3,
     null, 'عميل أونلاين', v_cust3_phone, 5,
     'البيتزا الفراخ الباربكيو من أحلى ما دقت',
     'pending', null, now() - interval '3 hours')
  on conflict do nothing;

  -- حملة واتساب مسودة ومستلموها
  insert into public.whatsapp_campaigns
    (id, tenant_id, branch_id, name, message, audience, status,
     scheduled_at, sent_count, created_by)
  values
    ('00000000-0000-4000-8000-000000001361', v_tenant, v_branch,
     'عرض نهاية الأسبوع',
     'أهلًا بيك في مطعم سفرة 🌙 خصم 20% على المشويات كل خميس وجمعة، وتوصيل مجاني للطلبات فوق 300 جنيه. اطلب دلوقتي!',
     'all_customers', 'draft', now() + interval '1 day', 0, v_admin)
  on conflict do nothing;

  insert into public.campaign_recipients
    (id, campaign_id, customer_id, phone, status, sent_at, error)
  select v.id, '00000000-0000-4000-8000-000000001361'::uuid,
         v.customer_id, v.phone, 'queued', null, null
    from (values
      ('00000000-0000-4000-8000-000000001365'::uuid, v_cust1, v_cust1_phone),
      ('00000000-0000-4000-8000-000000001366'::uuid, v_cust2, v_cust2_phone),
      ('00000000-0000-4000-8000-000000001367'::uuid, v_cust3, v_cust3_phone)
    ) as v(id, customer_id, phone)
   where v.phone is not null
  on conflict do nothing;

  -- تكاملات مقفولة (تُفعَّل من الإعدادات عند الربط الفعلي)
  insert into public.integration_settings
    (id, tenant_id, branch_id, provider, is_enabled, settings,
     last_sync_at, status)
  values
    ('00000000-0000-4000-8000-000000001371', v_tenant, v_branch, 'talabat',
     false, '{"store_id":"","auto_accept":false}'::jsonb, null, 'disabled'),
    ('00000000-0000-4000-8000-000000001372', v_tenant, v_branch, 'elmenus',
     false, '{"store_id":"","auto_accept":false}'::jsonb, null, 'disabled'),
    ('00000000-0000-4000-8000-000000001373', v_tenant, v_branch,
     'whatsapp_business', false,
     '{"phone_number_id":"","template_language":"ar"}'::jsonb, null, 'disabled'),
    ('00000000-0000-4000-8000-000000001374', v_tenant, v_branch,
     'silent_print', false,
     '{"printer_name":"طابعة الكاشير","paper_width":80,"copies":1}'::jsonb,
     null, 'disabled')
  on conflict do nothing;

  -- أسعار فرع: بيتزا أغلى 15 جنيه في الفرع، وصنف غير متاح مؤقتًا
  if v_branch is not null and v_item_pizza is not null then
    insert into public.branch_item_prices
      (id, branch_id, item_id, price, is_available)
    values
      ('00000000-0000-4000-8000-000000001381', v_branch, v_item_pizza,
       coalesce(v_price_pizza, 150) + 15, true),
      ('00000000-0000-4000-8000-000000001382', v_branch, v_item_burger,
       coalesce(v_price_burger, 155), true),
      ('00000000-0000-4000-8000-000000001383', v_branch, v_item_fries,
       coalesce(v_price_fries, 55), false)
    on conflict do nothing;
  end if;

  -- دفعات مخزون بتواريخ انتهاء قريبة وبعيدة
  if v_ing_meat is not null then
    insert into public.ingredient_batches
      (id, tenant_id, branch_id, ingredient_id, supplier_id, batch_code,
       qty_remaining, unit_cost, expiry_date, received_at)
    values
      ('00000000-0000-4000-8000-000000001391', v_tenant, v_branch,
       v_ing_meat, v_supplier, 'MEAT-2026-1227', 18,
       coalesce(v_cost_meat, 420), current_date + 2,
       now() - interval '1 day'),
      ('00000000-0000-4000-8000-000000001392', v_tenant, v_branch,
       v_ing_chicken, v_supplier, 'CHK-2026-1228', 35,
       coalesce(v_cost_chicken, 95), current_date + 3,
       now() - interval '12 hours'),
      ('00000000-0000-4000-8000-000000001393', v_tenant, v_branch,
       v_ing_cheese, v_supplier, 'MOZ-2026-1220', 12,
       coalesce(v_cost_cheese, 210), current_date + 12,
       now() - interval '2 days'),
      ('00000000-0000-4000-8000-000000001394', v_tenant, v_branch,
       v_ing_veg, v_supplier, 'VEG-2026-1229', 25,
       coalesce(v_cost_veg, 18), current_date + 5,
       now() - interval '6 hours')
    on conflict do nothing;
  end if;

  -- عضو مطعم تجريبي غير مفعّل: auth_user_id ده placeholder لا يطابق
  -- أي مستخدم Supabase Auth حقيقي. عند الربط الفعلي: أنشئ Auth user،
  -- وحدّث الصف بمعرفه الحقيقي وفعّله، أو احذفه وأدخل صفًا جديدًا
  -- (الخطوات الكاملة في auth-lockdown.sql).
  insert into public.tenant_members
    (id, tenant_id, branch_id, app_user_id, auth_user_id, email, role,
     is_active)
  values
    ('00000000-0000-4000-8000-000000001411', v_tenant, v_branch, v_admin,
     '00000000-0000-4000-8000-000000001499',
     'demo-admin@sufra.example', 'admin', false)
  on conflict do nothing;

  -- مفضلة عملاء
  insert into public.customer_favorites (id, tenant_id, customer_id, item_id)
  select v.id, v_tenant, v.customer_id, v.item_id
    from (values
      ('00000000-0000-4000-8000-000000001421'::uuid, v_cust1, v_item_pizza),
      ('00000000-0000-4000-8000-000000001422'::uuid, v_cust1, v_item_fries),
      ('00000000-0000-4000-8000-000000001423'::uuid, v_cust2, v_item_burger)
    ) as v(id, customer_id, item_id)
   where v.customer_id is not null and v.item_id is not null
  on conflict do nothing;
end $$;

commit;

-- تحقق سريع: يجب أن يرجع 15
select count(*) as phase3_tables
  from information_schema.tables
 where table_schema = 'public'
   and table_name in (
     'offers','offer_items','combos','combo_items','bill_splits',
     'table_transfers','customer_reviews','whatsapp_campaigns',
     'campaign_recipients','integration_settings','branch_item_prices',
     'ingredient_batches','print_jobs','tenant_members',
     'customer_favorites');
