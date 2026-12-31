-- =====================================================================
-- كاشير المطاعم — migration-2026-12-31-phase13.sql
-- تصليح جداول phase5 الأربعة: id لسه identity bigint على السيرفر،
-- والكود بيبعت uuid فالإضافة بتقع:
--   428C9 cannot insert a non-DEFAULT value into column "id"
--   Column "id" is an identity column defined as GENERATED ALWAYS.
-- (صورة محمد 2026-12-31: 63 عملية مستنية، كلها على الجداول دي.)
--
-- ليه phase12 ما صلّحش: قسم تحويل id كان بيحاول drop default وبعدين
-- تغيير النوع من غير ما يشيل الـ identity الأول، فوقع، والـ exception
-- handler بلع الخطأ وعدّى بـ notice — فلا التحويل تم ولا سياسات
-- الجداول الأربعة اتعملت.
--
-- هنا: مافيش exception handler خالص، ومافيش begin/commit شاملة.
-- كل قسم جمل مستقلة: لو جملة وقعت هتبان بالحرف، واللي قبلها ثابت.
-- الجداول الأربعة فاضية على السيرفر (اتأكدنا 2026-12-31) فالتحويل آمن.
-- التنفيذ بالنص الحرفي inline، مش بجلب الملف من رابط.
-- idempotent: إعادة التشغيل آمنة. لا يُنفَّذ auth-lockdown.sql هنا.
-- =====================================================================

-- ---------- 1) فك أي FK بيشاور على id الجداول الأربعة ----------
-- (لو موجودة أصلًا؛ بترجع في القسم 6 بعد التحويل)

do $$
declare r record;
begin
  for r in
    select con.conname, rel.relname as tbl
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_class ref on ref.oid = con.confrelid
      join pg_namespace ns on ns.oid = rel.relnamespace
     where con.contype = 'f'
       and ns.nspname = 'public'
       and ref.relname in ('supplier_invoices','supplier_payments',
                           'supplier_payment_methods','customer_payment_methods')
  loop
    execute format('alter table public.%I drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

-- ---------- 2) supplier_invoices: شيل identity وحوّل id لـ uuid ----------

alter table public.supplier_invoices alter column id drop identity if exists;
alter table public.supplier_invoices alter column id drop default;
alter table public.supplier_invoices alter column id type uuid using gen_random_uuid();
alter table public.supplier_invoices alter column id set default gen_random_uuid();

-- ---------- 3) supplier_payments ----------

alter table public.supplier_payments alter column id drop identity if exists;
alter table public.supplier_payments alter column id drop default;
alter table public.supplier_payments alter column id type uuid using gen_random_uuid();
alter table public.supplier_payments alter column id set default gen_random_uuid();

-- ---------- 4) supplier_payment_methods ----------

alter table public.supplier_payment_methods alter column id drop identity if exists;
alter table public.supplier_payment_methods alter column id drop default;
alter table public.supplier_payment_methods alter column id type uuid using gen_random_uuid();
alter table public.supplier_payment_methods alter column id set default gen_random_uuid();

-- ---------- 5) customer_payment_methods ----------

alter table public.customer_payment_methods alter column id drop identity if exists;
alter table public.customer_payment_methods alter column id drop default;
alter table public.customer_payment_methods alter column id type uuid using gen_random_uuid();
alter table public.customer_payment_methods alter column id set default gen_random_uuid();

-- ---------- 6) رجوع الـ FKs المعروفة (لو الأعمدة موجودة ونوعها uuid) ----------

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='supplier_payments'
                and column_name='invoice_id' and data_type='uuid') then
    execute $sql$ alter table public.supplier_payments
      add constraint supplier_payments_invoice_id_fkey
      foreign key (invoice_id) references public.supplier_invoices(id)
      on delete set null $sql$;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='supplier_payments'
                and column_name='method_id' and data_type='uuid') then
    execute $sql$ alter table public.supplier_payments
      add constraint supplier_payments_method_id_fkey
      foreign key (method_id) references public.supplier_payment_methods(id)
      on delete set null $sql$;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='purchase_orders'
                and column_name='supplier_invoice_id' and data_type='uuid') then
    execute $sql$ alter table public.purchase_orders
      add constraint purchase_orders_supplier_invoice_id_fkey
      foreign key (supplier_invoice_id) references public.supplier_invoices(id)
      on delete set null $sql$;
  end if;
end $$;

-- ---------- 7) صلاحيات وسياسات الجداول الأربعة ----------
-- (قسم 3 في phase12 وقع قبل ما يوصلها، فبتتعمل هنا صريحة)

grant select, insert, update, delete on table public.supplier_invoices to anon, authenticated;
grant select, insert, update, delete on table public.supplier_payments to anon, authenticated;
grant select, insert, update, delete on table public.supplier_payment_methods to anon, authenticated;
grant select, insert, update, delete on table public.customer_payment_methods to anon, authenticated;

alter table public.supplier_invoices enable row level security;
alter table public.supplier_payments enable row level security;
alter table public.supplier_payment_methods enable row level security;
alter table public.customer_payment_methods enable row level security;

drop policy if exists rls_select on public.supplier_invoices;
drop policy if exists rls_insert on public.supplier_invoices;
drop policy if exists rls_update on public.supplier_invoices;
drop policy if exists rls_delete on public.supplier_invoices;
create policy rls_select on public.supplier_invoices for select to anon, authenticated using (true);
create policy rls_insert on public.supplier_invoices for insert to anon, authenticated with check (true);
create policy rls_update on public.supplier_invoices for update to anon, authenticated using (true) with check (true);
create policy rls_delete on public.supplier_invoices for delete to anon, authenticated using (true);

drop policy if exists rls_select on public.supplier_payments;
drop policy if exists rls_insert on public.supplier_payments;
drop policy if exists rls_update on public.supplier_payments;
drop policy if exists rls_delete on public.supplier_payments;
create policy rls_select on public.supplier_payments for select to anon, authenticated using (true);
create policy rls_insert on public.supplier_payments for insert to anon, authenticated with check (true);
create policy rls_update on public.supplier_payments for update to anon, authenticated using (true) with check (true);
create policy rls_delete on public.supplier_payments for delete to anon, authenticated using (true);

drop policy if exists rls_select on public.supplier_payment_methods;
drop policy if exists rls_insert on public.supplier_payment_methods;
drop policy if exists rls_update on public.supplier_payment_methods;
drop policy if exists rls_delete on public.supplier_payment_methods;
create policy rls_select on public.supplier_payment_methods for select to anon, authenticated using (true);
create policy rls_insert on public.supplier_payment_methods for insert to anon, authenticated with check (true);
create policy rls_update on public.supplier_payment_methods for update to anon, authenticated using (true) with check (true);
create policy rls_delete on public.supplier_payment_methods for delete to anon, authenticated using (true);

drop policy if exists rls_select on public.customer_payment_methods;
drop policy if exists rls_insert on public.customer_payment_methods;
drop policy if exists rls_update on public.customer_payment_methods;
drop policy if exists rls_delete on public.customer_payment_methods;
create policy rls_select on public.customer_payment_methods for select to anon, authenticated using (true);
create policy rls_insert on public.customer_payment_methods for insert to anon, authenticated with check (true);
create policy rls_update on public.customer_payment_methods for update to anon, authenticated using (true) with check (true);
create policy rls_delete on public.customer_payment_methods for delete to anon, authenticated using (true);
