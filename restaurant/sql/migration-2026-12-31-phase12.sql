-- =====================================================================
-- كاشير المطاعم — migration-2026-12-31-phase12.sql
-- بديل phase11 بعد ما وقع تنفيذه على السيرفر بـ:
--   ERROR: 42703: column "user_id" does not exist
-- والترانزاكشن اتراجع كله (صلاحيات الكتابة ما اتنفذتش).
--
-- التشخيص (2026-12-31، فحص فعلي):
--  * ملف phase11 نفسه ما فيهوش كلمة user_id أصلًا (اتأكدنا من
--    الملف الخام على main)، يعني المحتوى المنفذ كان مختلف عن
--    الملف — نفس نمط phase6/7/9. التنفيذ لازم يبقى بالنص
--    الحرفي (inline) مش بجلب الملف من رابط.
--  * فحص أعمدة السيرفر فعليًا (REST): payments.user_id موجود،
--    وcustomers/tenant_members/app_users ما فيهومش user_id،
--    وcustomers.phone2 موجود خلاص (phase10 اتنفذ).
--  * أعمدة phase5 الناقصة على السيرفر مؤكدة بالفحص: توسعات
--    suppliers/purchase_orders/purchase_order_items مش موجودة،
--    وجداول phase5 الأربعة ناقصها الأعمدة اللي تحت.
--
-- إيه المختلف هنا عن phase11:
--  1) مافيش begin/commit شاملة: كل قسم بيتنفذ لوحده، فلو قسم
--     وقع اللي قبله يفضل ثابت — خصوصًا صلاحيات الكتابة (القسم 1)
--     اللي هي أصل مشكلة المزامنة، وهي أول حاجة بتتنفذ.
--  2) كل alter محروس بوجود الجدول وبيتنفذ ديناميكيًا، وكل عمود
--     معتمد عليه مؤكد بـ ADD COLUMN IF NOT EXISTS قبل استخدامه.
--  3) الأقسام الخطرة (تحويل id، تنظيف التكرار) محطوطة في
--     exception handler لكل جدول: لو وقعت بتطلع notice وبتكمل،
--     مش بتوقع الملف كله.
-- idempotent: إعادة التشغيل آمنة. لا يُنفَّذ auth-lockdown.sql هنا.
-- =====================================================================

-- ---------- 1) صلاحيات الكتابة لكل جداول السيستم (أول حاجة) ----------
do $$
declare t text;
begin
  foreach t in array array[
    'tenants','branches','app_users','categories','menu_items','item_variants',
    'modifier_groups','modifiers','item_modifier_groups','dining_areas',
    'dining_tables','customers','customer_addresses','orders','order_items',
    'order_item_modifiers','payments','kitchen_stations','ingredients','recipes',
    'recipe_lines','stock_movements','suppliers','purchase_orders',
    'purchase_order_items','drivers','delivery_zones','deliveries','reservations',
    'waitlist_entries','shifts','cash_movements','coupons','expenses','settings',
    'audit_logs','order_channels','order_channel_links','held_orders','refunds',
    'gift_cards','gift_card_ledger','loyalty_ledger','stock_counts',
    'stock_count_items','coupon_redemptions','app_settings','offers','offer_items',
    'combos','combo_items','bill_splits','table_transfers','customer_reviews',
    'whatsapp_campaigns','campaign_recipients','integration_settings',
    'branch_item_prices','ingredient_batches','print_jobs','tenant_members',
    'customer_favorites','order_status_history','discounts_applied',
    'customer_credit_ledger','driver_settlements','notifications',
    'supplier_invoices','supplier_payments','supplier_payment_methods',
    'customer_payment_methods','numbering_counters','customer_complaints']
  loop
    if to_regclass('public.'||t) is not null then
      execute format('grant select, insert, update, delete on table public.%I to anon, authenticated', t);
    end if;
  end loop;
end $$;

-- ---------- 2) جداول phase5: إنشاء لو مش موجودة + الأعمدة الناقصة ----------
do $$
begin
  execute $sql$ create table if not exists public.supplier_payment_methods (
    id uuid primary key default gen_random_uuid()) $sql$;
  execute $sql$ create table if not exists public.customer_payment_methods (
    id uuid primary key default gen_random_uuid()) $sql$;
  execute $sql$ create table if not exists public.supplier_invoices (
    id uuid primary key default gen_random_uuid()) $sql$;
  execute $sql$ create table if not exists public.supplier_payments (
    id uuid primary key default gen_random_uuid()) $sql$;

  execute $sql$ alter table public.supplier_payment_methods
    add column if not exists tenant_id uuid,
    add column if not exists branch_id uuid,
    add column if not exists code text,
    add column if not exists updated_at timestamptz not null default now() $sql$;

  execute $sql$ alter table public.customer_payment_methods
    add column if not exists tenant_id uuid,
    add column if not exists branch_id uuid,
    add column if not exists code text,
    add column if not exists is_cash boolean not null default false,
    add column if not exists is_credit boolean not null default false,
    add column if not exists updated_at timestamptz not null default now() $sql$;

  execute $sql$ alter table public.supplier_invoices
    add column if not exists branch_id uuid,
    add column if not exists po_id uuid,
    add column if not exists source text not null default 'manual' $sql$;

  execute $sql$ alter table public.supplier_payments
    add column if not exists tenant_id uuid,
    add column if not exists branch_id uuid,
    add column if not exists po_id uuid,
    add column if not exists invoice_id uuid,
    add column if not exists method_id uuid,
    add column if not exists method_name text,
    add column if not exists updated_at timestamptz not null default now() $sql$;
end $$;

-- ---------- 3) جداول phase5: id uuid + سياسات (لكل جدول لوحده) ----------
do $$
declare t text; idtype text;
begin
  foreach t in array array['supplier_invoices','supplier_payments',
                           'supplier_payment_methods','customer_payment_methods']
  loop
    begin
      if to_regclass('public.'||t) is null then continue; end if;

      select data_type into idtype from information_schema.columns
       where table_schema='public' and table_name=t and column_name='id';

      if idtype is not null and idtype <> 'uuid' then
        execute format('alter table public.%I alter column id drop default', t);
        execute format('alter table public.%I alter column id type uuid using gen_random_uuid()', t);
        execute format('alter table public.%I alter column id set default gen_random_uuid()', t);
      end if;

      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists rls_select on public.%I', t);
      execute format('drop policy if exists rls_insert on public.%I', t);
      execute format('drop policy if exists rls_update on public.%I', t);
      execute format('drop policy if exists rls_delete on public.%I', t);
      execute format('create policy rls_select on public.%I for select to anon, authenticated using (true)', t);
      execute format('create policy rls_insert on public.%I for insert to anon, authenticated with check (true)', t);
      execute format('create policy rls_update on public.%I for update to anon, authenticated using (true) with check (true)', t);
      execute format('create policy rls_delete on public.%I for delete to anon, authenticated using (true)', t);
    exception when others then
      raise notice 'phase12 section3 table % skipped: %', t, sqlerrm;
    end;
  end loop;
end $$;

-- ---------- 4) توسعات phase5 الناقصة (محروسة وديناميكية) ----------
do $$
begin
  if to_regclass('public.suppliers') is not null then
    execute $sql$ alter table public.suppliers
      add column if not exists opening_balance numeric(12,2) not null default 0 $sql$;
  end if;

  if to_regclass('public.purchase_orders') is not null then
    execute $sql$ alter table public.purchase_orders
      add column if not exists po_number int,
      add column if not exists received_at timestamptz,
      add column if not exists payment_type text,
      add column if not exists supplier_invoice_id uuid $sql$;
  end if;

  if to_regclass('public.purchase_order_items') is not null then
    execute $sql$ alter table public.purchase_order_items
      add column if not exists received_qty numeric(12,3),
      add column if not exists expiry_date date $sql$;
  end if;

  if to_regclass('public.customers') is not null then
    execute $sql$ alter table public.customers
      add column if not exists phone2 text $sql$;
  end if;
end $$;

-- ---------- 5) قيد طرق دفع payments: توسيع آمن ما يقعش على صف قديم ----------
do $$
declare
  methods text;
  r record;
begin
  if to_regclass('public.payments') is null then
    return;
  end if;

  -- تأكيد العمود المعتمد عليه قبل أي استخدام
  execute $sql$ alter table public.payments
    add column if not exists method text $sql$;

  select string_agg(quote_literal(m), ', ' order by m)
    into methods
    from (
      select unnest(array['cash','instapay','wallet','credit','gift_card',
                          'loyalty','card_terminal','bank_transfer',
                          'aggregator']) as m
      union
      select distinct method from public.payments
       where method is not null and btrim(method) <> ''
    ) s;

  for r in
    select conname from pg_constraint
     where conrelid = 'public.payments'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%method%'
  loop
    execute format('alter table public.payments drop constraint %I', r.conname);
  end loop;

  execute format(
    'alter table public.payments add constraint payments_method_check '
    'check (method in (%s))', methods);
end $$;

-- ---------- 6) تنظيف صفوف مكررة بالحرف (لكل جدول لوحده) ----------
do $$
declare t text; cols text;
begin
  foreach t in array array[
    'modifier_groups','modifiers','dining_areas','customer_addresses','recipes',
    'stock_movements','purchase_order_items','drivers','delivery_zones',
    'deliveries','reservations','waitlist_entries','cash_movements','audit_logs',
    'gift_cards','table_transfers','order_status_history','customer_credit_ledger',
    'driver_settlements']
  loop
    begin
      if to_regclass('public.'||t) is null then continue; end if;

      select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
        into cols
        from information_schema.columns
       where table_schema='public' and table_name=t and column_name <> 'id';

      if cols is null then continue; end if;

      execute format(
        'delete from public.%I a using public.%I b where a.id > b.id and (%s) is not distinct from (%s)',
        t, t,
        (select string_agg('a.'||quote_ident(column_name), ', ' order by ordinal_position)
           from information_schema.columns
          where table_schema='public' and table_name=t and column_name <> 'id'),
        (select string_agg('b.'||quote_ident(column_name), ', ' order by ordinal_position)
           from information_schema.columns
          where table_schema='public' and table_name=t and column_name <> 'id'));
    exception when others then
      raise notice 'phase12 section6 table % skipped: %', t, sqlerrm;
    end;
  end loop;
end $$;
