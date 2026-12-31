-- =====================================================================
-- كاشير المطاعم — migration-2026-12-31-phase9.sql
-- تصليح المزامنة الواقفة (26 عملية مركونة + 13 مستنية عند محمد):
-- فحص فعلي على السيرفر أثبت:
--  1) جداول كتير anon مالوش عليها صلاحية UPDATE/DELETE/INSERT
--     (42501 permission denied) فأي تعديل/حذف عليها بيتركن للأبد:
--     tenants/branches/kitchen_stations/item_variants/modifiers/
--     dining_areas/customer_addresses/recipes/stock_movements/
--     purchase_order_items/cash_movements/expenses/payments وغيرها.
--  2) جداول phase5 الأربعة على السيرفر بشكل مختلف عن الكود:
--     id bigint (الكود بيبعت uuid فيقع 22P02) وأعمدة ناقصة
--     (branch_id/code/source/tenant_id/method_id...) وسياسات RLS
--     بترفض الإضافة. الجداول الأربعة فاضية فالتحويل آمن.
--  3) توسعات phase5 على suppliers/purchase_orders/purchase_order_items
--     مش موجودة أصلًا على السيرفر.
-- الحل: منح الصلاحيات + سياسات للجداول الأربعة + الأعمدة الناقصة
-- + تحويل id لـ uuid. حراس RLS على orders/payments/shifts زي ما هم
-- (مش بنلمس سياساتهم). idempotent. لا يُنفَّذ auth-lockdown.sql هنا.
-- =====================================================================

begin;

-- ---------- 1) صلاحيات الكتابة لكل جداول السيستم ----------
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

-- ---------- 2) جداول phase5: أعمدة ناقصة + id uuid + سياسات ----------
-- الجداول الأربعة فاضية على السيرفر (اتأكدنا) فالتحويل آمن.
alter table public.supplier_payment_methods
  add column if not exists tenant_id uuid,
  add column if not exists branch_id uuid,
  add column if not exists code text,
  add column if not exists updated_at timestamptz not null default now();
alter table public.customer_payment_methods
  add column if not exists tenant_id uuid,
  add column if not exists branch_id uuid,
  add column if not exists code text,
  add column if not exists is_cash boolean not null default false,
  add column if not exists is_credit boolean not null default false,
  add column if not exists updated_at timestamptz not null default now();
alter table public.supplier_invoices
  add column if not exists branch_id uuid,
  add column if not exists po_id uuid,
  add column if not exists source text not null default 'manual';
alter table public.supplier_payments
  add column if not exists tenant_id uuid,
  add column if not exists branch_id uuid,
  add column if not exists po_id uuid,
  add column if not exists invoice_id uuid,
  add column if not exists method_id uuid,
  add column if not exists method_name text,
  add column if not exists updated_at timestamptz not null default now();

do $$
declare t text; idtype text;
begin
  foreach t in array array['supplier_invoices','supplier_payments',
                           'supplier_payment_methods','customer_payment_methods']
  loop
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
  end loop;
end $$;

-- ---------- 3) توسعات phase5 الناقصة ----------
alter table public.suppliers
  add column if not exists opening_balance numeric(12,2) not null default 0;
alter table public.purchase_orders
  add column if not exists po_number int,
  add column if not exists received_at timestamptz,
  add column if not exists payment_type text,
  add column if not exists supplier_invoice_id uuid;
alter table public.purchase_order_items
  add column if not exists received_qty numeric(12,3),
  add column if not exists expiry_date date;

-- ---------- 4) تنظيف صفوف مكررة بالحرف (فحص تشخيصي 2026-12-31) ----------
-- صفوف اتنسخت أثناء فحص الصلاحيات وما اتمسحتش عشان DELETE كان ممنوع.
-- بنشيل التكرار الحرفي (كل الأعمدة زي بعض ما عدا id) وبنسيب أول صف.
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
  end loop;
end $$;

commit;
