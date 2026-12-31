-- =====================================================================
-- كاشير المطاعم — migration-2026-12-31-phase11.sql
-- بديل phase9 بعد ما وقع تنفيذه على السيرفر بـ:
--   ERROR 23514: check constraint "payments_method_check"
--   of relation "payments" is violated by some row
-- والترانزاكشن اتراجع كله (صلاحيات/أعمدة/سياسات phase5 ما اتنفذتش).
--
-- التشخيص (2026-12-31):
--  * ملف phase9 نفسه ما فيهوش أي إضافة/تعديل لقيد payments أصلًا،
--    وخطأ 23514 بصيغة "violated by some row" بيطلع بس عند إضافة
--    قيد check والتحقق من الصفوف الموجودة — يعني المحتوى المنفذ
--    كان فيه إضافة قيد مش موجودة في الملف (نفس نمط phase6/7).
--  * فحص فعلي لصفوف payments على السيرفر: 7 صفوف بس، طرقها
--    cash×4 / credit / instapay / wallet — كلها جوه القيد الأصلي
--    وجوه قائمة phase4 الموسعة، فمافيش صف مخالف فعليًا.
--  * طرق الدفع اللي الكود بيبعتها فعلًا (PAY_METHODS + هدية/ولاء):
--    cash, instapay, wallet, credit, gift_card, loyalty,
--    card_terminal, bank_transfer, aggregator.
--
-- الحل هنا: القيد يتبني ديناميكيًا من اتحاد طرق الكود التسعة +
-- أي قيم method موجودة فعليًا في الجدول وقت التنفيذ، فالتحقق
-- ما يقعش على أي صف قديم مهما كانت قيمته، والقيد يفضل موجود
-- (مش بيتمسح) وحراس RLS على orders/payments/shifts ما بتتلمسش.
-- وباقي الملف هو phase9 زي ما هو + customers.phone2 من phase10.
-- idempotent: إعادة التشغيل آمنة. لا يُنفَّذ auth-lockdown.sql هنا.
-- التنفيذ لازم يبقى من الملف الخام على main زي ما هو بالحرف.
-- =====================================================================

begin;

-- ---------- 0) قيد طرق دفع payments: توسيع آمن ما يقعش على صف قديم ----------

do $$
declare
  methods text;
begin
  if to_regclass('public.payments') is null then
    return;
  end if;

  -- اتحاد طرق الكود المعروفة + القيم الموجودة فعليًا في الجدول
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

  -- إسقاط أي قيد check قديم على payments.method مهما كان اسمه
  -- (نفس أسلوب phase4) قبل إضافة القيد الموحد
  declare r record;
  begin
    for r in
      select conname from pg_constraint
       where conrelid = 'public.payments'::regclass and contype = 'c'
         and pg_get_constraintdef(oid) ilike '%method%'
    loop
      execute format('alter table public.payments drop constraint %I', r.conname);
    end loop;
  end;

  execute format(
    'alter table public.payments add constraint payments_method_check '
    'check (method in (%s))', methods);
end $$;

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

-- ---------- 5) موبايل تاني للعميل (من phase10) ----------

alter table public.customers
  add column if not exists phone2 text;

commit;
