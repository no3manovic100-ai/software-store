-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-31-phase5.sql
-- دفعة v2026-12-31.4: الموردين والمشتريات على طريقة السوبر ماركت —
-- فواتير الموردين (يدوية وتلقائية من الاستلام)، مدفوعات الموردين،
-- طرق دفع الموردين، طرق دفع العملاء.
-- 4 جداول جديدة — الإجمالي في الكود بعدها 71 جدولًا
-- (36 أساسي + 11 phase2 + 15 phase3 + 5 phase4 + 4 phase5).
--
-- طريقة التشغيل: الصق الملف كله في Supabase SQL Editor (مشروع
-- "Restaurant pos") وشغّله مرة واحدة. الملف idempotent: إعادة تشغيله
-- لا تكسر ولا تكرر البيانات (create if not exists + on conflict do nothing).
-- الأفضل تشغيله بعد rls-hardening.sql حتى تُركَّب حرّاس منع العمليات
-- الجماعية (guard_row_cap) على الجداول الجديدة؛ وإن شُغّل قبله، أعد
-- تشغيله بعده مرة واحدة لتركيب الحرّاس — إعادة التشغيل آمنة.
-- قبل تنفيذ الملف الواجهة شغالة محليًا fallback للجداول الأربعة،
-- وبتشيل الأعمدة الجديدة من طلبات السيرفر فمافيش حاجة بتتكسر.
--
-- كمان بيوسّع جداول موجودة:
--   * suppliers.opening_balance (رصيد افتتاحي — الرصيد المستحق =
--     افتتاحي + فواتير − مدفوعات).
--   * purchase_orders: po_number / received_at / payment_type
--     (آجل credit أو نقدي cash) / supplier_invoice_id + حالة draft
--     (مسودة) في قيد الحالة.
--   * purchase_order_items: received_qty / expiry_date (صلاحية السطر).
--
-- RLS بنفس نمط phase4: سياسات منفصلة لكل عملية
-- (rls_select/insert/update/delete) لدورَي anon و authenticated حتى
-- يشتغل السيستم الحالي كما هو دون Auth، مع guard_row_cap إن وُجد.
-- الجداول الأربعة قابلة للتعديل والحذف من المتصفح لأن تعديل/حذف أمر
-- شراء مستلم بيعكس الاستلام (فاتورة ودفعة تتمسح) وطرق الدفع بتتعدل
-- وتتوقف من الإعدادات.
-- العزل الحقيقي بين المطاعم بـ Supabase Auth في auth-lockdown.sql —
-- لا يُنفَّذ إلا بعد إنشاء Auth users وربطهم في tenant_members.
--
-- بيانات تجريبية «مطعم سفرة»: معرفات sid من 1600
-- (00000000-0000-4000-8000-0000000016xx)، والكيانات المرتبطة تُحلّ
-- بـ select من بيانات demo الموجودة فعلًا على السيرفر. إن لم يوجد
-- مطعم demo، تُنشأ الجداول فقط ويُتخطى الزرع بهدوء.
-- لا فاتورة إلكترونية ولا بوابة كارت (ماكينة خارجية تسجيل بس) ولا
-- عملات غير الجنيه ولا محاسبة كاملة — خارج النطاق بقرار محمد.
-- =====================================================================

begin;

create extension if not exists pgcrypto;

-- ---------- طرق دفع الموردين (قائمة مستقلة من الإعدادات) ----------
create table if not exists public.supplier_payment_methods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  code text not null,
  name text not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, code)
);

-- ---------- طرق دفع العملاء (الكود من قيم payments.method المعروفة) ----------
create table if not exists public.customer_payment_methods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  code text not null check (code in
    ('cash','instapay','wallet','credit','gift_card','loyalty',
     'card_terminal','bank_transfer','aggregator')),
  name text not null,
  is_cash boolean not null default false,
  is_credit boolean not null default false,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- فواتير الموردين (يدوية أو تلقائية من استلام أمر شراء) ----------
create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  po_id uuid references public.purchase_orders(id) on delete set null,
  invoice_number text,
  source text not null default 'manual'
    check (source in ('manual','purchase_order')),
  total numeric(12,2) not null default 0 check (total >= 0),
  invoice_date date,
  notes text,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- مدفوعات الموردين ----------
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  po_id uuid references public.purchase_orders(id) on delete set null,
  invoice_id uuid references public.supplier_invoices(id) on delete set null,
  method_id uuid references public.supplier_payment_methods(id) on delete set null,
  method_name text,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  payment_date date,
  notes text,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- فهارس ----------
create index if not exists idx_supplier_invoices_supplier
  on public.supplier_invoices (supplier_id, created_at desc);
create index if not exists idx_supplier_invoices_po
  on public.supplier_invoices (po_id);
create index if not exists idx_supplier_invoices_tenant
  on public.supplier_invoices (tenant_id, created_at desc);
create index if not exists idx_supplier_payments_supplier
  on public.supplier_payments (supplier_id, created_at desc);
create index if not exists idx_supplier_payments_po
  on public.supplier_payments (po_id);
create index if not exists idx_supplier_payments_tenant
  on public.supplier_payments (tenant_id, created_at desc);
create index if not exists idx_customer_payment_methods_tenant
  on public.customer_payment_methods (tenant_id, sort_order);
create index if not exists idx_supplier_payment_methods_tenant
  on public.supplier_payment_methods (tenant_id, sort_order);

-- ---------- توسيع جداول موجودة ----------
alter table public.suppliers
  add column if not exists opening_balance numeric(12,2) not null default 0;

alter table public.purchase_orders
  add column if not exists po_number int,
  add column if not exists received_at timestamptz,
  add column if not exists payment_type text
    check (payment_type is null or payment_type in ('credit','cash')),
  add column if not exists supplier_invoice_id uuid
    references public.supplier_invoices(id) on delete set null;

alter table public.purchase_order_items
  add column if not exists received_qty numeric(12,3),
  add column if not exists expiry_date date;

-- حالة مسودة لأوامر الشراء
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
     where conrelid = 'public.purchase_orders'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.purchase_orders drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.purchase_orders drop constraint if exists purchase_orders_status_check;
alter table public.purchase_orders add constraint purchase_orders_status_check
  check (status in ('draft','pending','received','partial','cancelled'));

-- ---------- RLS بنفس نمط phase4 ----------
-- select/insert/update/delete: الجداول الأربعة كلها (عكس الاستلام
-- بيمسح فاتورة ودفعة، وطرق الدفع بتتعدل وتتوقف من الإعدادات).
do $$
declare
  t text;
  all_tables text[] := array[
    'supplier_invoices','supplier_payments',
    'supplier_payment_methods','customer_payment_methods'];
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
      'grant select, insert, update, delete on table public.%I to anon, authenticated', t);
    execute format(
      'create policy rls_select on public.%I '
      'for select to anon, authenticated using (true)', t);
    execute format(
      'create policy rls_insert on public.%I '
      'for insert to anon, authenticated with check (true)', t);
    execute format(
      'create policy rls_update on public.%I '
      'for update to anon, authenticated using (true) with check (true)', t);
    execute format(
      'create policy rls_delete on public.%I '
      'for delete to anon, authenticated using (true)', t);
    if has_cap then
      execute format('drop trigger if exists guard_cap_insert on public.%I', t);
      execute format(
        'create trigger guard_cap_insert before insert on public.%I '
        'for each row execute function public.guard_row_cap(''100'')', t);
      execute format('drop trigger if exists guard_cap_update on public.%I', t);
      execute format(
        'create trigger guard_cap_update before update on public.%I '
        'for each row execute function public.guard_row_cap(''5'')', t);
      execute format('drop trigger if exists guard_cap_delete on public.%I', t);
      execute format(
        'create trigger guard_cap_delete before delete on public.%I '
        'for each row execute function public.guard_row_cap(''5'')', t);
    end if;
  end loop;

  -- أعمدة هوية ثابتة بالتعديل
  if has_imm then
    for r in
      select * from (values
        ('supplier_invoices','tenant_id,branch_id,supplier_id'),
        ('supplier_payments','tenant_id,branch_id,supplier_id'),
        ('supplier_payment_methods','tenant_id,branch_id'),
        ('customer_payment_methods','tenant_id,branch_id')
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

-- ---------- بيانات تجريبية «مطعم سفرة» (sid من 1600) ----------
do $$
declare
  v_tenant uuid;
  v_branch uuid;
  v_admin uuid;
  v_meat uuid;
  v_veg uuid;
  v_dairy uuid;
  v_po uuid;
begin
  select id into v_tenant from public.tenants where code = 'demo' limit 1;
  if v_tenant is null then
    return; -- مافيش مطعم demo: الجداول اتعملت والزرع اتخطى بهدوء
  end if;
  select id into v_branch from public.branches
   where tenant_id = v_tenant order by created_at limit 1;
  select id into v_admin from public.app_users
   where tenant_id = v_tenant and role = 'admin' order by created_at limit 1;
  select id into v_meat from public.suppliers
   where tenant_id = v_tenant and name like '%اللحوم%' order by created_at limit 1;
  select id into v_veg from public.suppliers
   where tenant_id = v_tenant and name like '%خضار%' order by created_at limit 1;
  select id into v_dairy from public.suppliers
   where tenant_id = v_tenant and name like '%ألبان%' order by created_at limit 1;
  select id into v_po from public.purchase_orders
   where supplier_id = v_meat and status = 'received'
   order by created_at desc limit 1;

  insert into public.supplier_payment_methods
    (id, tenant_id, branch_id, code, name, sort_order, is_active)
  values
    ('00000000-0000-4000-8000-000000001601', v_tenant, v_branch, 'cash', 'نقدي', 1, true),
    ('00000000-0000-4000-8000-000000001602', v_tenant, v_branch, 'bank_transfer', 'تحويل بنكي', 2, true),
    ('00000000-0000-4000-8000-000000001603', v_tenant, v_branch, 'cheque', 'شيك', 3, true)
  on conflict do nothing;

  insert into public.customer_payment_methods
    (id, tenant_id, branch_id, code, name, is_cash, is_credit, sort_order, is_active)
  values
    ('00000000-0000-4000-8000-000000001611', v_tenant, v_branch, 'cash', 'كاش', true, false, 1, true),
    ('00000000-0000-4000-8000-000000001612', v_tenant, v_branch, 'instapay', 'انستاباي', false, false, 2, true),
    ('00000000-0000-4000-8000-000000001613', v_tenant, v_branch, 'wallet', 'محفظة', false, false, 3, true),
    ('00000000-0000-4000-8000-000000001614', v_tenant, v_branch, 'card_terminal', 'ماكينة كارت خارجية', false, false, 4, true),
    ('00000000-0000-4000-8000-000000001615', v_tenant, v_branch, 'bank_transfer', 'تحويل بنكي', false, false, 5, true),
    ('00000000-0000-4000-8000-000000001616', v_tenant, v_branch, 'credit', 'آجل', false, true, 6, true),
    ('00000000-0000-4000-8000-000000001617', v_tenant, v_branch, 'aggregator', 'مجمع عند التطبيق', false, false, 7, true)
  on conflict do nothing;

  if v_meat is not null then
    insert into public.supplier_invoices
      (id, tenant_id, branch_id, supplier_id, po_id, invoice_number, source,
       total, invoice_date, notes, created_by, created_at)
    values
      ('00000000-0000-4000-8000-000000001621', v_tenant, v_branch, v_meat,
       v_po, 'PO-1', 'purchase_order', 8400, current_date,
       'فاتورة تلقائية من استلام أمر شراء (تجريبي)', v_admin,
       now() - interval '26 hours')
    on conflict do nothing;

    insert into public.supplier_payments
      (id, tenant_id, branch_id, supplier_id, po_id, invoice_id, method_id,
       method_name, amount, payment_date, notes, created_by, created_at)
    values
      ('00000000-0000-4000-8000-000000001631', v_tenant, v_branch, v_meat,
       null, '00000000-0000-4000-8000-000000001621',
       '00000000-0000-4000-8000-000000001602', 'تحويل بنكي', 5200,
       current_date, 'سداد جزئي من فاتورة اللحوم (تجريبي)', v_admin,
       now() - interval '20 hours')
    on conflict do nothing;
  end if;

  if v_veg is not null then
    insert into public.supplier_invoices
      (id, tenant_id, branch_id, supplier_id, po_id, invoice_number, source,
       total, invoice_date, notes, created_by, created_at)
    values
      ('00000000-0000-4000-8000-000000001622', v_tenant, v_branch, v_veg,
       null, '4521', 'manual', 850, current_date,
       'خضار اليوم (فاتورة يدوية تجريبية)', v_admin, now() - interval '5 hours')
    on conflict do nothing;
  end if;

  if v_dairy is not null then
    insert into public.supplier_invoices
      (id, tenant_id, branch_id, supplier_id, po_id, invoice_number, source,
       total, invoice_date, notes, created_by, created_at)
    values
      ('00000000-0000-4000-8000-000000001623', v_tenant, v_branch, v_dairy,
       null, '778', 'manual', 1200, current_date,
       'أجبان وألبان (تجريبي)', v_admin, now() - interval '30 hours')
    on conflict do nothing;

    insert into public.supplier_payments
      (id, tenant_id, branch_id, supplier_id, po_id, invoice_id, method_id,
       method_name, amount, payment_date, notes, created_by, created_at)
    values
      ('00000000-0000-4000-8000-000000001632', v_tenant, v_branch, v_dairy,
       null, '00000000-0000-4000-8000-000000001623',
       '00000000-0000-4000-8000-000000001601', 'نقدي', 1200,
       current_date, 'سداد كامل (تجريبي)', v_admin, now() - interval '28 hours')
    on conflict do nothing;
  end if;
end $$;

commit;

-- تحقق سريع: يجب أن يرجع 4
select count(*) as phase5_tables
  from information_schema.tables
 where table_schema = 'public'
   and table_name in (
     'supplier_invoices','supplier_payments',
     'supplier_payment_methods','customer_payment_methods');
