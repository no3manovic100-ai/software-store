-- تسجيل «كاشير المطاعم» في منصة جاهز (مشروع software-store: usvjempuolhcfqokssby)
-- الأسعار لسه محمد ما حددهاش: الأسعار 0 والنظام مخفي (visible=false)
-- وحالته soon عشان ما يظهرش للعملاء بسعر غلط. لما يحدد السعر:
-- يتعدل monthly_price/yearly_price من لوحة الأدمن ويتفعّل الظهور.
-- ملف idempotent: تشغيله أكثر من مرة آمن، وبيحدّث بيانات النظام من غير ما يمس الأسعار أو الظهور لو اتعدلوا بعد كده.

insert into public.systems (
  name, slug, category, monthly_price, yearly_price, one_time_price,
  features, visible, description, icon, sort_order, trial_days, screenshots,
  app_url, backend_ref, current_version, product_status
)
select
  'كاشير المطاعم',
  'restaurant',
  'أغذية ومشروبات',
  0, 0, 0,
  '["كاشير صالة وتيك أواي ودليفري في شاشة واحدة", "خريطة صالة تفاعلية: اسحب الترابيزات لمكانها الحقيقي ودوس عليها لفتح فاتورتها", "شاشة مطبخ KDS بأقسام تحضير ومؤقتات لكل طلب", "طلبات أونلاين من صفحة طلب للعميل مع مناطق توصيل وتتبع للطلب", "منيو بأحجام وإضافات ووصفات تخصم من المخزون تلقائيًا", "إدارة دليفري وسواقين وتسوية نقدية الكاش عند الاستلام", "ورديات وكاش درج وتقارير مبيعات يومية", "بيشتغل من غير نت وبيزامن لما النت يرجع، وكل البيانات على السيرفر"]'::jsonb,
  false,
  'سيستم كاشير مطاعم كامل: صالة وتيك أواي ودليفري وطلبات أونلاين، خريطة صالة تفاعلية، شاشة مطبخ، مخزون ووصفات، سواقين وتسوية كاش، ورديات وتقارير — بالعربي وبيشتغل من غير نت.',
  '🍽️',
  coalesce((select max(sort_order) from public.systems), 0) + 1,
  14,
  '[]'::jsonb,
  'https://no3manovic100-ai.github.io/software-store/restaurant/',
  'lsoxywszhkvfichbsjcw',
  'v2026-12-29.7',
  'soon'
where not exists (select 1 from public.systems where slug = 'restaurant');

-- تحديث البيانات الوصفية فقط لو النظام موجود قبل كده
-- (مش بنلمس الأسعار ولا visible ولا product_status عشان ما نبوّظش أي تعديل يدوي من الأدمن)
update public.systems set
  name = 'كاشير المطاعم',
  category = 'أغذية ومشروبات',
  features = '["كاشير صالة وتيك أواي ودليفري في شاشة واحدة", "خريطة صالة تفاعلية: اسحب الترابيزات لمكانها الحقيقي ودوس عليها لفتح فاتورتها", "شاشة مطبخ KDS بأقسام تحضير ومؤقتات لكل طلب", "طلبات أونلاين من صفحة طلب للعميل مع مناطق توصيل وتتبع للطلب", "منيو بأحجام وإضافات ووصفات تخصم من المخزون تلقائيًا", "إدارة دليفري وسواقين وتسوية نقدية الكاش عند الاستلام", "ورديات وكاش درج وتقارير مبيعات يومية", "بيشتغل من غير نت وبيزامن لما النت يرجع، وكل البيانات على السيرفر"]'::jsonb,
  description = 'سيستم كاشير مطاعم كامل: صالة وتيك أواي ودليفري وطلبات أونلاين، خريطة صالة تفاعلية، شاشة مطبخ، مخزون ووصفات، سواقين وتسوية كاش، ورديات وتقارير — بالعربي وبيشتغل من غير نت.',
  icon = '🍽️',
  trial_days = 14,
  app_url = 'https://no3manovic100-ai.github.io/software-store/restaurant/',
  backend_ref = 'lsoxywszhkvfichbsjcw',
  current_version = 'v2026-12-29.7'
where slug = 'restaurant';

-- تحقق
select slug, name, category, monthly_price, yearly_price, visible, product_status,
       trial_days, app_url, backend_ref, current_version
from public.systems where slug = 'restaurant';
