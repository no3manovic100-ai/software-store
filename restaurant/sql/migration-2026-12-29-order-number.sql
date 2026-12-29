-- كاشير المطاعم v2026-12-29.2 — ترقيم طلبات فريد من السيرفر
-- المشروع: Restaurant pos (lsoxywszhkvfichbsjcw)
-- السبب: الكاشير وصفحة العميل كانوا بيحسبوا max(order_number)+1 محليًا،
-- فطلب كاشير وطلب أونلاين خدوا نفس الرقم #1014.
-- الواجهة الجديدة ما بتبعتش order_number وبتستلم الرقم من السيرفر.
-- لحد ما الـ migration دي تتنفذ، الواجهة بتطالب برقم فاضي وبتتأكد إنه مش مستخدم.

begin;

-- 1) تسلسل أرقام الطلبات، يبدأ بعد أكبر رقم موجود
create sequence if not exists public.order_number_seq;

select setval(
  'public.order_number_seq',
  greatest(coalesce((select max(order_number) from public.orders), 1000), 1000),
  true
);

-- 2) إصلاح الأرقام المكررة الحالية: الأقدم يحتفظ برقمه،
--    والباقي ياخد أرقام جديدة من التسلسل
with dup as (
  select id,
         row_number() over (
           partition by tenant_id, order_number
           order by created_at asc, id asc
         ) as rn
  from public.orders
  where order_number is not null
)
update public.orders o
set order_number = nextval('public.order_number_seq')
from dup
where dup.id = o.id
  and dup.rn > 1;

-- 3) أي طلب جديد من غير رقم ياخد الرقم اللي بعده من التسلسل تلقائيًا
alter table public.orders
  alter column order_number set default nextval('public.order_number_seq');

alter sequence public.order_number_seq owned by public.orders.order_number;

-- 4) منع التكرار نهائيًا داخل كل مطعم
create unique index if not exists orders_tenant_order_number_uniq
  on public.orders (tenant_id, order_number)
  where order_number is not null;

commit;
