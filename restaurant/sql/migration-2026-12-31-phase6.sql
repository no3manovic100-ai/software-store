-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-31-phase6.sql
-- دفعة v2026-12-31.5: ترقيم منفصل لكل نوع على السيرفر + ظهور الصنف
-- أون لاين + قنوات البرومو كود.
--   * جدول numbering_counters (عداد مستقل لكل نوع) + RPC
--     next_doc_number الذرية — الكاشير والأونلاين ما يكرروش رقم.
--   * orders.type_number / orders.invoice_number
--   * refunds.refund_number / shifts.shift_number
--   * supplier_invoices.doc_number
--   * menu_items.show_online (يظهر في صفحة طلب العميل ولا لأ)
--   * coupons.channels (القنوات اللي الكوبون يشتغل عليها، فاضي = الكل)
-- جدول جديد واحد — الإجمالي بعدها 72 جدولًا.
-- idempotent: إعادة التشغيل آمنة. لا يُنفَّذ auth-lockdown.sql هنا.
-- تصليح 2026-12-31: التنفيذ الأول وقع بـ ERROR 42703 column
-- "shift_number" does not exist ورجع كله (الجداول فضلت 71)، لأن
-- جداول shifts/refunds موجودة أصلًا من غير أعمدة الترقيم. دلوقتي:
-- ADD COLUMN IF NOT EXISTS لكل عمود جديد قبل أي استخدام، وكل
-- تحديثات الترقيم وزرع العدادات SQL ديناميكي (EXECUTE) بيتنفذ
-- بعد إضافة الأعمدة، فبيشتغل حتى لو الملف اتنفذ كجملة واحدة.
-- تصليح تاني 2026-12-31: التنفيذ وقع بـ ERROR 42703 column
-- "order_source" does not exist — العمود ده مش موجود في orders
-- أصلًا (التصنيف الحقيقي orders.order_type من schema.sql وقيده
-- في phase4، والقناة orders.channel). اتراجع الملف كله مقابل
-- schema.sql وphase2/3/4/5: مفيش order_source في أي حتة، وكل
-- عمود الملف بيعتمد عليه بقى مؤكد بـ ADD COLUMN IF NOT EXISTS
-- قبل استخدامه، والتحديثات الديناميكية اتقسمت جملة جملة.
-- =====================================================================

begin;

create extension if not exists pgcrypto;

-- ---------- عدادات الترقيم ----------
create table if not exists public.numbering_counters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  counter_key text not null check (counter_key in
    ('dine_in','takeaway','pickup','delivery','sales_invoice',
     'purchase_invoice','refund','shift')),
  prefix text not null default '',
  start_number int not null default 1 check (start_number >= 1),
  last_number int not null default 0 check (last_number >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, counter_key)
);

-- ---------- أعمدة الترقيم والظهور والقنوات ----------
-- تأكيد الأعمدة اللي الترقيم بيعتمد عليها (موجودة أصلًا من
-- schema.sql/phase2/phase4/phase5 — دي شبكة أمان بس، no-op لو موجودة):
alter table public.orders
  add column if not exists tenant_id uuid,
  add column if not exists order_type text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists type_number int,
  add column if not exists invoice_number int;

alter table public.refunds
  add column if not exists tenant_id uuid,
  add column if not exists created_at timestamptz not null default now();

alter table public.shifts
  add column if not exists branch_id uuid,
  add column if not exists opened_at timestamptz;

alter table public.supplier_invoices
  add column if not exists tenant_id uuid,
  add column if not exists created_at timestamptz not null default now();

alter table public.branches
  add column if not exists tenant_id uuid,
  add column if not exists created_at timestamptz not null default now();

alter table public.refunds
  add column if not exists refund_number int;

alter table public.shifts
  add column if not exists shift_number int;

alter table public.supplier_invoices
  add column if not exists doc_number int;

alter table public.menu_items
  add column if not exists show_online boolean not null default true;

alter table public.coupons
  add column if not exists channels text not null default '';

-- ---------- تعديل كل القديم بالترقيم الجديد بترتيبه الزمني ----------
-- ديناميكي عمدًا: بيتنفذ بعد ADD COLUMN اللي فوق، فالأعمدة الجديدة
-- (type_number/invoice_number/refund_number/shift_number/doc_number)
-- وجدول numbering_counters بيبقوا موجودين وقت تحليل الجمل دي.
do $backfill$
begin
  -- لو اترقمت 4 فواتير محل، اللي جاي يبدأ من 5، وهكذا في كل نوع.
  execute $sql$
  with numbered as (
    select id, row_number() over (
             partition by tenant_id, order_type order by created_at asc, id asc) as rn
      from public.orders
  )
  update public.orders o set type_number = n.rn
    from numbered n where n.id = o.id;

  $sql$;
  execute $sql$
  with numbered as (
    select id, row_number() over (
             partition by tenant_id order by created_at asc, id asc) as rn
      from public.orders
  )
  update public.orders o set invoice_number = n.rn
    from numbered n where n.id = o.id;

  $sql$;
  execute $sql$
  with numbered as (
    select id, row_number() over (
             partition by tenant_id order by created_at asc, id asc) as rn
      from public.refunds
  )
  update public.refunds r set refund_number = n.rn
    from numbered n where n.id = r.id;

  $sql$;
  execute $sql$
  with numbered as (
    select s.id, row_number() over (
             partition by b.tenant_id order by s.opened_at asc, s.id asc) as rn
      from public.shifts s join public.branches b on b.id = s.branch_id
  )
  update public.shifts s set shift_number = n.rn
    from numbered n where n.id = s.id;

  $sql$;
  execute $sql$
  with numbered as (
    select id, row_number() over (
             partition by tenant_id order by created_at asc, id asc) as rn
      from public.supplier_invoices
  )
  update public.supplier_invoices i set doc_number = n.rn
    from numbered n where n.id = i.id;

  $sql$;
  execute $sql$
  -- ---------- زرع العدادات من أكبر رقم موجود لكل مطعم ----------
  insert into public.numbering_counters
    (tenant_id, branch_id, counter_key, prefix, start_number, last_number)
  select t.id,
         (select b.id from public.branches b where b.tenant_id = t.id
           order by b.created_at asc limit 1),
         k.counter_key, k.prefix, 1,
         coalesce(case k.counter_key
           when 'dine_in' then (select max(type_number) from public.orders o where o.tenant_id = t.id and o.order_type = 'dine_in')
           when 'takeaway' then (select max(type_number) from public.orders o where o.tenant_id = t.id and o.order_type = 'takeaway')
           when 'pickup' then (select max(type_number) from public.orders o where o.tenant_id = t.id and o.order_type = 'pickup')
           when 'delivery' then (select max(type_number) from public.orders o where o.tenant_id = t.id and o.order_type = 'delivery')
           when 'sales_invoice' then (select max(invoice_number) from public.orders o where o.tenant_id = t.id)
           when 'purchase_invoice' then (select max(doc_number) from public.supplier_invoices i where i.tenant_id = t.id)
           when 'refund' then (select max(refund_number) from public.refunds r where r.tenant_id = t.id)
           when 'shift' then (select max(s.shift_number) from public.shifts s
                                join public.branches b on b.id = s.branch_id where b.tenant_id = t.id)
         end, 0)
    from public.tenants t
    cross join (values
      ('dine_in','صالة-'),('takeaway','تيك-'),('pickup','استلام-'),
      ('delivery','دليفري-'),('sales_invoice','مبيعات-'),
      ('purchase_invoice','مشتريات-'),('refund','مرتجع-'),('shift','وردية-')
    ) as k(counter_key, prefix)
  on conflict (tenant_id, counter_key) do update
    set last_number = excluded.last_number,
        updated_at = now();
  $sql$;
end
$backfill$;

-- ---------- الرقم اللي بعده ذريًا من السيرفر ----------
create or replace function public.next_doc_number(
  p_tenant uuid, p_key text, p_prefix text, p_start int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  insert into public.numbering_counters
    (tenant_id, counter_key, prefix, start_number, last_number)
  values (p_tenant, p_key, coalesce(p_prefix,''), greatest(coalesce(p_start,1),1),
          greatest(coalesce(p_start,1),1))
  on conflict (tenant_id, counter_key) do update
    set last_number = greatest(public.numbering_counters.last_number + 1,
                               greatest(coalesce(p_start,1),1)),
        prefix = coalesce(p_prefix, public.numbering_counters.prefix),
        start_number = greatest(coalesce(p_start,1),1),
        updated_at = now()
  returning last_number into n;
  return n;
end $$;

revoke all on function public.next_doc_number(uuid,text,text,int) from public;
grant execute on function public.next_doc_number(uuid,text,text,int)
  to anon, authenticated;

-- ---------- RLS بنفس نمط phase5 ----------
-- ديناميكي برضه عشان جدول numbering_counters لسه متعمل في نفس الملف.
do $rls$
begin
  execute $sql$
  alter table public.numbering_counters enable row level security;
  drop policy if exists demo_all_access on public.numbering_counters;
  drop policy if exists rls_select on public.numbering_counters;
  drop policy if exists rls_insert on public.numbering_counters;
  drop policy if exists rls_update on public.numbering_counters;
  drop policy if exists rls_delete on public.numbering_counters;
  revoke all on table public.numbering_counters from public, anon, authenticated;
  grant select, insert, update, delete on table public.numbering_counters
    to anon, authenticated;
  create policy rls_select on public.numbering_counters
    for select to anon, authenticated using (true);
  create policy rls_insert on public.numbering_counters
    for insert to anon, authenticated with check (true);
  create policy rls_update on public.numbering_counters
    for update to anon, authenticated using (true) with check (true);
  create policy rls_delete on public.numbering_counters
    for delete to anon, authenticated using (true);
  $sql$;
end
$rls$;

do $$
begin
  if to_regprocedure('public.guard_row_cap()') is not null then
    execute 'drop trigger if exists guard_cap_insert on public.numbering_counters';
    execute 'create trigger guard_cap_insert before insert on public.numbering_counters '
         || 'for each row execute function public.guard_row_cap(''100'')';
    execute 'drop trigger if exists guard_cap_update on public.numbering_counters';
    execute 'create trigger guard_cap_update before update on public.numbering_counters '
         || 'for each row execute function public.guard_row_cap(''5'')';
    execute 'drop trigger if exists guard_cap_delete on public.numbering_counters';
    execute 'create trigger guard_cap_delete before delete on public.numbering_counters '
         || 'for each row execute function public.guard_row_cap(''5'')';
  end if;
  if to_regprocedure('public.set_updated_at()') is not null then
    execute 'drop trigger if exists trg_numbering_counters_updated_at on public.numbering_counters';
    execute 'create trigger trg_numbering_counters_updated_at before update '
         || 'on public.numbering_counters for each row execute function public.set_updated_at()';
  end if;
end $$;

commit;
