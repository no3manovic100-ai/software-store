-- داشبورد جاهز الحية: أعمدة إضافية بس، من غير حذف أو تغيير بيانات موجودة.
-- آمن للتنفيذ أكتر من مرة. المشروع: usvjempuolhcfqokssby

-- اشتراك العميل: نوع الاستضافة والباقة والإضافات وبنية الـ Dedicated
alter table public.customer_products add column if not exists hosting_type text not null default 'shared';
alter table public.customer_products add column if not exists package text not null default 'basic';
alter table public.customer_products add column if not exists addons jsonb not null default '[]'::jsonb;
alter table public.customer_products add column if not exists custom_price numeric;
alter table public.customer_products add column if not exists grace_days integer not null default 5;
alter table public.customer_products add column if not exists login_code text;
alter table public.customer_products add column if not exists gmail text;
alter table public.customer_products add column if not exists github_url text;
alter table public.customer_products add column if not exists supabase_url text;
alter table public.customer_products add column if not exists live_url text;
alter table public.customer_products add column if not exists prov_status text not null default 'none';
alter table public.customer_products add column if not exists notes text;

-- طلبات التجربة: مصدر الطلب وملاحظات
alter table public.trial_requests add column if not exists source text;
alter table public.trial_requests add column if not exists notes text;

-- تذاكر الدعم: اسم العميل نصيًا (لو مش مربوط بعميل مسجل)
alter table public.support_tickets add column if not exists client_name text;

-- سجل نشاط الداشبورد
create table if not exists public.dashboard_activity(
  id uuid primary key default gen_random_uuid(),
  text text not null,
  created_at timestamptz not null default now());
alter table public.dashboard_activity enable row level security;
drop policy if exists "auth manage dashboard_activity" on public.dashboard_activity;
create policy "auth manage dashboard_activity" on public.dashboard_activity
  for all to authenticated using(true) with check(true);
grant select,insert,update,delete on public.dashboard_activity to authenticated;

-- تأكيد صلاحيات الجداول اللي الداشبورد بتستخدمها للمستخدم المسجل
grant select,insert,update,delete on
  public.systems, public.platform_customers, public.customer_products,
  public.platform_payments, public.support_tickets, public.trial_requests,
  public.settings
to authenticated;
