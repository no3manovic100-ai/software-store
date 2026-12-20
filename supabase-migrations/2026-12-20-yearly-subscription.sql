-- شغال: اشتراك شهري / سنوي (السنوي = 10 شهور، شهرين مجاناً)
-- آمن للتنفيذ أكتر من مرة. العمود القديم one_time_price يفضل موجود للتوافق.
do $$
begin
  if to_regclass('public.systems') is not null then
    alter table public.systems add column if not exists yearly_price numeric;
    -- تعبئة مبدئية: نفس قيمة «مرة واحدة» الحالية، ولو مش موجودة 10 أضعاف الشهري
    update public.systems
       set yearly_price = coalesce(nullif(one_time_price, 0), monthly_price * 10)
     where yearly_price is null or yearly_price = 0;
  end if;

  if to_regclass('public.trial_requests') is not null then
    alter table public.trial_requests add column if not exists preferred_plan text;
  end if;

  -- اسم المتجر في الإعدادات لو محفوظ بالاسم القديم
  if to_regclass('public.settings') is not null then
    update public.settings set value = 'شغال'
     where key = 'storeName' and value = 'متجر البرامج';
  end if;
end $$;
