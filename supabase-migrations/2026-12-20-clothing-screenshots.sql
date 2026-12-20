-- Seed clothing/shoes store screenshots (repo assets) if none set yet.
update public.systems set screenshots = jsonb_build_array(
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/clothing-cashier.svg','caption','شاشة الكاشير — كل موديل بمقاساته وألوانه وبيع سريع بالباركود'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/clothing-inventory.svg','caption','المخزون — متغيرات كل صنف (مقاس × لون) برصيد وسعر وباركود خاص'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/clothing-labels.svg','caption','تيكت الباركود والأسعار لكل قطعة بمقاسها ولونها'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/clothing-reports.svg','caption','تقارير المبيعات والمرتجعات وطرق الدفع'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/clothing-shift.svg','caption','الوردية X / Z ومطابقة الصندوق')
) where slug in ('clothes','clothing') and (screenshots is null or screenshots = '[]'::jsonb);
