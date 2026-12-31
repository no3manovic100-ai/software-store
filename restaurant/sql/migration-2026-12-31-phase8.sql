-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-31-phase8.sql
-- دفعة v2026-12-31.11: تسجيل العملاء — شكاوى العملاء على ملف العميل
-- (طلب محمد: كل عميل متسجل بطلباته وشكاواه).
--   * جدول جديد: public.customer_complaints (الإجمالي يبقى 73 جدولًا)
-- idempotent: إعادة التشغيل آمنة. لا يُنفَّذ auth-lockdown.sql هنا.
-- دروس phase6/7: الجدول بيتعمل CREATE TABLE IF NOT EXISTS، وكل عمود
-- معتمد عليه مؤكد بـ ADD COLUMN IF NOT EXISTS، وأي تحديث بيستخدم
-- الجدول الجديد SQL ديناميكي (EXECUTE).
-- الجداول المعتمدة موجودة فعلًا: tenants / customers / orders.
-- التنفيذ لازم يبقى من الملف الخام على main زي ما هو بالحرف.
-- =====================================================================

begin;

create table if not exists public.customer_complaints (
  id uuid primary key,
  tenant_id uuid,
  customer_id uuid,
  order_id uuid,
  subject text,
  details text,
  status text not null default 'open',
  resolution text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- تأكيد الأعمدة لو الجدول كان موجود بشكل مختلف (no-op لو سليم)
alter table public.customer_complaints
  add column if not exists tenant_id uuid,
  add column if not exists customer_id uuid,
  add column if not exists order_id uuid,
  add column if not exists subject text,
  add column if not exists details text,
  add column if not exists status text not null default 'open',
  add column if not exists resolution text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists resolved_at timestamptz;

-- RLS بنفس نمط باقي الجداول: تفعيل + سياسة مفتوحة للـ anon/authenticated
-- (العزل الحقيقي لسه في auth-lockdown.sql ومش بيتنفذ هنا)
do $$
begin
  execute $sql$ alter table public.customer_complaints enable row level security $sql$;
  execute $sql$ drop policy if exists customer_complaints_all on public.customer_complaints $sql$;
  execute $sql$ create policy customer_complaints_all on public.customer_complaints
                 for all to anon, authenticated using (true) with check (true) $sql$;
end $$;

commit;
