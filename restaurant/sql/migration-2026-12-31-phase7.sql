-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | migration-2026-12-31-phase7.sql
-- دفعة v2026-12-31.10: ربط تحويل إنستا باي/المحفظة بالطلب
-- بالرقم المرجعي (طلب محمد).
--   * orders.pay_method / pay_status / pay_reference /
--     pay_proof_url / pay_reject_reason / pay_confirmed_at
--   * settings.instapay_enabled / settings.wallet_enabled
--     (توجلز ظهور الدفع بالتحويل في صفحة طلب العميل؛
--      العناوين نفسها موجودة أصلًا: settings.instapay /
--      settings.wallet_number من schema.sql)
-- مافيش جداول جديدة — الإجمالي يفضل 72 جدولًا.
-- idempotent: إعادة التشغيل آمنة. لا يُنفَّذ auth-lockdown.sql هنا.
-- دروس phase6: كل عمود جديد بـ ADD COLUMN IF NOT EXISTS، وأي
-- تحديث بيستخدم الأعمدة الجديدة SQL ديناميكي (EXECUTE) عشان
-- يشتغل حتى لو الملف اتنفذ كجملة واحدة. أسماء الأعمدة المعتمدة
-- (orders.notes / orders.paid / orders.total) من schema.sql.
-- =====================================================================

begin;

-- ---------- أعمدة الدفع بالتحويل على الطلب ----------
alter table public.orders
  add column if not exists pay_method text,
  add column if not exists pay_status text,
  add column if not exists pay_reference text,
  add column if not exists pay_proof_url text,
  add column if not exists pay_reject_reason text,
  add column if not exists pay_confirmed_at timestamptz;

-- ---------- توجلز الدفع بالتحويل في الإعدادات ----------
alter table public.settings
  add column if not exists instapay_enabled boolean not null default true,
  add column if not exists wallet_enabled boolean not null default true;

-- ---------- تعبئة الطلبات القديمة من ملاحظاتها (ديناميكي) ----------
do $$
begin
  -- طريقة الدفع من نص الملاحظات اللي صفحة العميل كانت بتكتبه
  execute $sql$
    update public.orders
       set pay_method = case
             when notes like '%الدفع: انستاباي%' then 'instapay'
             when notes like '%الدفع: محفظة%' then 'wallet'
             else pay_method end
     where pay_method is null
       and (notes like '%الدفع: انستاباي%' or notes like '%الدفع: محفظة%')
  $sql$;
  -- الرقم المرجعي لو كان اتكتب في الملاحظات
  execute $sql$
    update public.orders
       set pay_reference = trim(substring(notes from 'رقم مرجعي: ([^|]+)'))
     where pay_reference is null
       and notes like '%رقم مرجعي:%'
  $sql$;
  -- حالة الدفع: مدفوع بالكامل = اتأكد، فيه مرجع = انتظار تأكيد،
  -- تحويل من غير مرجع = انتظار الرقم، غير كده غير مدفوع
  execute $sql$
    update public.orders
       set pay_status = case
             when pay_method in ('instapay','wallet')
                  and coalesce(paid,0) >= coalesce(total,0)
                  and coalesce(total,0) > 0 then 'confirmed'
             when pay_method in ('instapay','wallet')
                  and pay_reference is not null
                  and pay_reference <> '' then 'pending_confirmation'
             when pay_method in ('instapay','wallet')
                  then 'awaiting_reference'
             else 'unpaid' end
     where pay_status is null
  $sql$;
end $$;

commit;
