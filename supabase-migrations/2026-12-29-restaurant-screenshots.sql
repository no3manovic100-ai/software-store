-- Seed restaurant POS screenshots (repo assets) if none set yet.
-- نفس صيغة سكرينات السوبر ماركت والملابس: systems.screenshots jsonb
-- [{url, caption}] والصور SVG في assets/screenshots/ في الريبو.
-- ملف idempotent: تشغيله أكثر من مرة آمن، ولو الأدمن حط سكرينات بنفسه
-- مش هيتغطى عليها. مش بيلمس visible ولا الأسعار ولا product_status
-- (النظام يفضل مخفي soon بسعر صفر لحد ما محمد يحدد السعر).
update public.systems set screenshots = jsonb_build_array(
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/restaurant-cashier.svg','caption','شاشة الكاشير — صالة وتيك أواي ودليفري، واختيار الطاولة فوق فاتورتها'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/restaurant-floor.svg','caption','خريطة الصالة التفاعلية — الترابيزات في أماكنها الحقيقية ودوس على أي طاولة لفتح فاتورتها'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/restaurant-kds.svg','caption','شاشة المطبخ KDS — أقسام تحضير ومؤقت لكل طلب وتنبيه للمتأخر'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/restaurant-online.svg','caption','طلبات أونلاين — قبول وتتبع وتوصيل من صفحة طلب العميل'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/restaurant-reports.svg','caption','تقارير المبيعات والأرباح وقنوات البيع وطرق الدفع')
) where slug = 'restaurant' and (screenshots is null or screenshots = '[]'::jsonb);
