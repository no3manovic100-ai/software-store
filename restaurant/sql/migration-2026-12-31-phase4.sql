-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-31-phase4.sql
-- دفعة v2026-12-31.2: سجل حالات الطلبات، الخصومات المطبقة بأسبابها،
-- كشف حساب الآجل للعملاء، تسويات السواقين، الإشعارات الداخلية.
-- 5 جداول جديدة — الإجمالي في الكود بعدها 67 جدولًا
-- (36 أساسي + 11 phase2 + 15 phase3 + 5 phase4).
-- على السيرفر حاليًا 47 جدولًا: phase3 (15) وphase4 (5) لسه محتاجين
-- تنفيذ — الواجهة بتشتغل محليًا fallback لحد ما الملفين يتنفذوا.
--
-- طريقة التشغيل: الصق الملف كله في Supabase SQL Editor (مشروع
-- "Restaurant pos") وشغّله مرة واحدة. الملف idempotent: إعادة تشغيله
-- لا تكسر ولا تكرر البيانات (create if not exists + on conflict do nothing).
-- الأفضل تشغيله بعد rls-hardening.sql حتى تُركَّب حرّاس منع العمليات
-- الجماعية (guard_row_cap) على الجداول الجديدة؛ وإن شُغّل قبله، أعد
-- تشغيله بعده مرة واحدة لتركيب الحرّاس — إعادة التشغيل آمنة.
--
-- كمان بيوسّع قيود موجودة:
--   * payments.method: إضافة card_terminal (ماكينة كارت خارجية — تسجيل
--     فقط، مش بوابة دفع)، bank_transfer (تحويل بنكي)، aggregator
--     (مجمع عند التطبيق) + عمود tip_amount (بقشيش).
--   * orders.order_type: إضافة pickup (استلام من المحل).
--   * orders: discount_reason / tip_amount / stock_state /
--     stock_restored (تتبع خصم وترجيع مكونات المخزون من غير تكرار).
--   * stock_movements.order_id: ربط حركة المخزون بطلبها.
-- قبل تنفيذ الملف، الواجهة بتسجل طرق الدفع الجديدة والبقشيش بمرجع
-- واضح في payments.reference وpickup كـ takeaway، فمافيش حاجة بتتكسر.
--
-- RLS بنفس نمط phase3/rls-hardening: سياسات منفصلة لكل عملية
-- (rls_select/insert/update/delete) لدورَي anon و authenticated حتى
-- يشتغل السيستم الحالي كما هو دون Auth، مع guard_row_cap إن وُجد.
-- جداول السجلات (order_status_history / customer_credit_ledger /
-- driver_settlements) إضافة وقراءة فقط من المتصفح — بلا تعديل ولا حذف.
-- discounts_applied قابلة للحذف (تعديل طلب بيستبدل سجل خصوماته)،
-- وnotifications قابلة للتعديل (تعليم كمقروء) والحذف.
-- العزل الحقيقي بين المطاعم بـ Supabase Auth في auth-lockdown.sql —
-- لا يُنفَّذ إلا بعد إنشاء Auth users وربطهم في tenant_members.
--
-- بيانات تجريبية «مطعم سفرة»: معرفات sid من 1500
-- (00000000-0000-4000-8000-0000000015xx)، والكيانات المرتبطة تُحلّ
-- بـ select من بيانات demo الموجودة فعلًا على السيرفر. إن لم يوجد
-- مطعم demo، تُنشأ الجداول فقط ويُتخطى الزرع بهدوء.
-- لا فاتورة إلكترونية ولا بوابة كارت ولا عملات غير الجنيه ولا محاسبة
-- كاملة — خارج النطاق بقرار محمد.
-- =====================================================================

begin;

create extension if not exists pgcrypto;

-- ---------- سجل حالات الطلبات ----------
create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  from_status text check (from_status is null or from_status in
    ('new','accepted','preparing','ready','out_for_delivery','delivered','completed','cancelled')),
  to_status text not null check (to_status in
    ('new','accepted','preparing','ready','out_for_delivery','delivered','completed','cancelled')),
  note text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- الخصومات المطبقة وأسبابها ----------
create table if not exists public.discounts_applied (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  source text not null default 'manual'
    check (source in ('manual','coupon','offer')),
  code text,
  reason text,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- كشف حساب الآجل للعملاء ----------
-- amount موقّع: موجب = آجل جديد (charge)، سالب = سداد (payment).
create table if not exists public.customer_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  type text not null default 'charge'
    check (type in ('charge','payment','adjust')),
  amount numeric(12,2) not null default 0,
  balance_after numeric(12,2) not null default 0,
  method text check (method is null or method in
    ('cash','instapay','wallet','credit','gift_card','loyalty',
     'card_terminal','bank_transfer','aggregator')),
  note text,
  user_id uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- تسويات السواقين ----------
create table if not exists public.driver_settlements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  driver_id uuid not null references public.drivers(id) on delete cascade,
  shift_id uuid references public.shifts(id) on delete set null,
  amount_expected numeric(12,2) not null default 0 check (amount_expected >= 0),
  amount_settled numeric(12,2) not null default 0 check (amount_settled >= 0),
  difference numeric(12,2) not null default 0,
  note text,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- الإشعارات الداخلية ----------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  type text not null default 'info',
  title text not null,
  body text,
  order_id uuid references public.orders(id) on delete cascade,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------- فهارس ----------
create index if not exists idx_order_status_history_order
  on public.order_status_history (order_id, created_at);
create index if not exists idx_order_status_history_tenant
  on public.order_status_history (tenant_id, created_at desc);
create index if not exists idx_discounts_applied_order
  on public.discounts_applied (order_id);
create index if not exists idx_discounts_applied_tenant
  on public.discounts_applied (tenant_id, created_at desc);
create index if not exists idx_customer_credit_ledger_customer
  on public.customer_credit_ledger (customer_id, created_at desc);
create index if not exists idx_customer_credit_ledger_tenant
  on public.customer_credit_ledger (tenant_id, created_at desc);
create index if not exists idx_driver_settlements_driver
  on public.driver_settlements (driver_id, created_at desc);
create index if not exists idx_driver_settlements_tenant
  on public.driver_settlements (tenant_id, created_at desc);
create index if not exists idx_notifications_tenant_unread
  on public.notifications (tenant_id, is_read, created_at desc);
create index if not exists idx_notifications_order
  on public.notifications (order_id);

-- ---------- توسيع قيود وأعمدة موجودة ----------
-- طرق دفع تسجيل إضافية + بقشيش (تسجيل فقط — مافيش بوابة دفع بالكارت)
alter table public.payments
  add column if not exists tip_amount numeric(12,2) not null default 0
  check (tip_amount >= 0);

do $$
declare r record;
begin
  -- إسقاط أي قيد check قديم على payments.method مهما كان اسمه
  for r in
    select conname from pg_constraint
     where conrelid = 'public.payments'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%method%'
  loop
    execute format('alter table public.payments drop constraint %I', r.conname);
  end loop;
  -- إسقاط أي قيد check قديم على orders.order_type مهما كان اسمه
  for r in
    select conname from pg_constraint
     where conrelid = 'public.orders'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%order_type%'
  loop
    execute format('alter table public.orders drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check
  check (method in ('cash','instapay','wallet','credit','gift_card','loyalty',
                    'card_terminal','bank_transfer','aggregator'));

alter table public.orders drop constraint if exists orders_order_type_check;
alter table public.orders add constraint orders_order_type_check
  check (order_type in ('dine_in','takeaway','delivery','pickup'));

alter table public.orders
  add column if not exists discount_reason text,
  add column if not exists tip_amount numeric(12,2) not null default 0
    check (tip_amount >= 0),
  add column if not exists stock_state text
    check (stock_state is null or stock_state in ('deducted','restored')),
  add column if not exists stock_restored jsonb not null default '{}'::jsonb;

alter table public.stock_movements
  add column if not exists order_id uuid
  references public.orders(id) on delete set null;
create index if not exists idx_stock_movements_order
  on public.stock_movements (order_id);

-- ---------- RLS بنفس نمط phase3 ----------
-- select/insert: الجداول الخمسة كلها.
-- update: notifications بس (تعليم كمقروء).
-- delete: discounts_applied وnotifications بس.
do $$
declare
  t text;
  all_tables text[] := array[
    'order_status_history','discounts_applied','customer_credit_ledger',
    'driver_settlements','notifications'];
  update_tables text[] := array['notifications'];
  delete_tables text[] := array['discounts_applied','notifications'];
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

  -- أعمدة هوية ثابتة بالتعديل (notifications هي الوحيدة القابلة للتعديل)
  if has_imm then
    for r in
      select * from (values
        ('notifications','tenant_id,branch_id,order_id')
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

-- ---------- بيانات تجريبية «مطعم سفرة» (sid من 1500) ----------
do $$
declare
  v_tenant uuid;
  v_branch uuid;
  v_admin uuid;
  v_cashier uuid;
  v_order uuid;
  v_order_num int;
  v_customer uuid;
  v_customer_balance numeric;
  v_driver uuid;
  v_shift uuid;
begin
  select id into v_tenant from public.tenants where code = 'demo' limit 1;
  if v_tenant is null then
    return; -- مافيش مطعم demo: الجداول اتعملت والزرع اتخطى بهدوء
  end if;
  select id into v_branch from public.branches
   where tenant_id = v_tenant order by created_at limit 1;
  select id into v_admin from public.app_users
   where tenant_id = v_tenant and role = 'admin' order by created_at limit 1;
  select id into v_cashier from public.app_users
   where tenant_id = v_tenant and role = 'cashier' order by created_at limit 1;
  select id, order_number into v_order, v_order_num from public.orders
   where tenant_id = v_tenant and status <> 'cancelled'
   order by created_at desc limit 1;
  select id, credit_balance into v_customer, v_customer_balance
    from public.customers
   where tenant_id = v_tenant
   order by (credit_balance > 0) desc, created_at limit 1;
  select id into v_driver from public.drivers
   where branch_id = v_branch order by created_at limit 1;
  select id into v_shift from public.shifts
   where branch_id = v_branch order by opened_at desc limit 1;

  if v_order is not null then
    insert into public.order_status_history
      (id, tenant_id, branch_id, order_id, from_status, to_status, note,
       user_id, created_at)
    values
      ('00000000-0000-4000-8000-000000001501', v_tenant, v_branch, v_order,
       'new', 'accepted', 'قبول من الكاشير (تجريبي)', v_cashier,
       now() - interval '40 minutes'),
      ('00000000-0000-4000-8000-000000001502', v_tenant, v_branch, v_order,
       'accepted', 'preparing', 'بدأ التحضير في المطبخ (تجريبي)', v_cashier,
       now() - interval '38 minutes')
    on conflict do nothing;

    insert into public.discounts_applied
      (id, tenant_id, branch_id, order_id, source, code, reason, amount,
       user_id, created_at)
    values
      ('00000000-0000-4000-8000-000000001511', v_tenant, v_branch, v_order,
       'manual', '', 'خصم عميل دائم (تجريبي)', 25, v_admin,
       now() - interval '42 minutes')
    on conflict do nothing;

    insert into public.notifications
      (id, tenant_id, branch_id, type, title, body, order_id, is_read,
       created_at)
    values
      ('00000000-0000-4000-8000-000000001541', v_tenant, v_branch,
       'online_order',
       'طلب أونلاين جديد #' || coalesce(v_order_num::text, ''),
       'إشعار داخلي تجريبي — الطلبات الجديدة هتظهر هنا مع صوت تنبيه',
       v_order, false, now() - interval '16 minutes'),
      ('00000000-0000-4000-8000-000000001542', v_tenant, v_branch,
       'low_stock', 'مخزون منخفض: جبنة موزاريلا',
       'الباقي أقل من حد التنبيه — راجع المخزون',
       null, false, now() - interval '90 minutes')
    on conflict do nothing;
  end if;

  if v_customer is not null then
    insert into public.customer_credit_ledger
      (id, tenant_id, branch_id, customer_id, order_id, type, amount,
       balance_after, method, note, user_id, created_at)
    values
      ('00000000-0000-4000-8000-000000001521', v_tenant, v_branch,
       v_customer, null, 'charge',
       coalesce(nullif(v_customer_balance, 0), 250),
       coalesce(nullif(v_customer_balance, 0), 250),
       'credit', 'رصيد آجل افتتاحي (تجريبي)', v_cashier,
       now() - interval '1 day')
    on conflict do nothing;
  end if;

  if v_driver is not null then
    insert into public.driver_settlements
      (id, tenant_id, branch_id, driver_id, shift_id, amount_expected,
       amount_settled, difference, note, created_by, created_at)
    values
      ('00000000-0000-4000-8000-000000001531', v_tenant, v_branch,
       v_driver, v_shift, 491, 491, 0, 'تسوية كاملة (تجريبي)', v_cashier,
       now() - interval '2 hours'),
      ('00000000-0000-4000-8000-000000001532', v_tenant, v_branch,
       v_driver, v_shift, 300, 280, -20,
       'باقي 20 ج.م هيسلمها مع التسوية الجاية (تجريبي)', v_cashier,
       now() - interval '1 hour')
    on conflict do nothing;
  end if;
end $$;

commit;

-- تحقق سريع: يجب أن يرجع 5
select count(*) as phase4_tables
  from information_schema.tables
 where table_schema = 'public'
   and table_name in (
     'order_status_history','discounts_applied','customer_credit_ledger',
     'driver_settlements','notifications');
