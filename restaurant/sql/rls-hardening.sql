-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | rls-hardening.sql
-- تشديد حماية قاعدة البيانات قبل أول عميل حقيقي (بديل demo_all_access)
-- المشروع: Supabase "Restaurant pos" (ref: lsoxywszhkvfichbsjcw)
-- الأساس المدروس: schema.sql (36 جدول) + واجهة v2026-12-29.9
--                 (restaurant/js/app.js + restaurant/order/index.html)
--                 + مراعاة كتابات v2026-12-29.10 على نفس الجداول الـ36
--                 (منها حذف مصروف من شاشة التقارير).
--
-- طريقة التشغيل: الصق الملف كله في Supabase SQL Editor وشغّله مرة واحدة.
--   يُفضّل تشغيل migration-2026-12-29-order-number.sql قبله (ترقيم الطلبات
--   من السيرفر) حتى لا تحتاج الواجهة لمطالبة رقم الطلب يدويًا.
--   الملف idempotent: إعادة تشغيله آمنة ولا تكسر شيئًا.
--   بعد التشغيل: تجربة كاملة (دخول، طلب كاشير، دفع، وردية، طلب أونلاين
--   من صفحة العميل، تتبع طلب) قبل تسليم أي عميل. خطوات التحقق والتراجع
--   (rollback) في آخر الملف.
--
-- ماذا يفعل هذا الملف؟
--   1) يحذف سياسة demo_all_access (كل شيء مسموح) من الجداول الـ36.
--   2) يضع سياسات منفصلة لكل عملية (select/insert/update/delete) حسب ما
--      تستخدمه الواجهة فعليًا فقط — لا أكثر:
--        - الحذف ممنوع تمامًا على 22 جدولًا (طلبات/مدفوعات/ورديات/
--          إعدادات/مطاعم/فروع/حركات خزنة/مخزون/تدقيق... إلخ).
--        - التعديل ممنوع على 18 جدولًا (مدفوعات وحركات مالية = إضافة فقط
--          append-only، أحجام وإضافات ووصفات تُدار بالإضافة والحذف...).
--        - الإضافة ممنوعة على tenants/branches/kitchen_stations
--          (لا إنشاء مطعم أو فرع وهمي من المتصفح).
--   3) يضيف "حرّاس" (triggers) على الكتابة من anon/authenticated فقط:
--        - منع العمليات الجماعية في طلب واحد (تعديل/حذف > 5 صفوف،
--          إضافة > 100 صف) — الواجهة دائمًا تكتب صفًا صفًا.
--        - أعمدة الهوية ثابتة: لا نقل صف لمطعم/فرع آخر (tenant_id/
--          branch_id/order_id/id/created_at لا تتغير بالتعديل).
--        - اتساق بين المطاعم/الفروع: فرع الطلب من نفس مطعمه، منطقة
--          التوصيل والطاولة والطيار من نفس الفرع، صنف الطلب من نفس
--          المطعم، وردية الدفع من نفس فرع الطلب... إلخ.
--        - حماية مالية: الطلب الجديد مدفوعه صفر وحالته ليست مكتملًا،
--          إجمالي الطلب = مجموع بنوده، الخصم لا يتجاوز الفرعي،
--          المدفوع لا يزيد إلا بقدر مدفوعات مسجلة فعلًا ولا يقل،
--          الدفع لا يتجاوز المتبقي ولا يُسجل على طلب ملغي، الوردية
--          المقفولة لا تُفتح ولا تُعدّل، وردية مفتوحة واحدة لكل فرع،
--          حذف آخر مدير نشط أو تعطيله ممنوع، حذف طاولة عليها طلب
--          مفتوح ممنوع، حذف مكوّن له حركات مخزون ممنوع (عطّله بدلًا
--          من حذفه)، حذف مصروف ورديته مقفولة ممنوع، حدود معقولة
--          للأسعار والمبالغ والكميات ضد القيم العبثية.
--        - إصلاح صغير مصاحب: حالة التوصيل 'picked_up' التي تستخدمها
--          الواجهة لم تكن في قيد deliveries فكان تحديثها يفشل على
--          السيرفر — تُضاف للقيد هنا.
--   4) ينشئ دوال RPC جاهزة للمرحلة التالية (لا تستخدمها الواجهة الحالية
--      ولا تغيّر سلوكها): app_login / public_menu / place_online_order /
--      track_online_order — انظر قسم "المرحلة التالية" آخر الملف.
--
-- ⚠️ حدود الحماية بصراحة (بدون Supabase Auth حقيقي):
--   الواجهة الحالية تعمل بمفتاح anon/publishable العام من المتصفح،
--   وتسجيل الدخول مقارنة كلمة سر داخل المتصفح بعد جلب كل الجداول
--   (loadData يجلب الـ36 جدولًا select=* قبل الدخول، وأي جدول يفشل
--   جلبه يُسقط السيستم للوضع التجريبي). لذلك:
--   - القراءة (select) تبقى مفتوحة على الـ36 جدولًا كلها، بما فيها
--     كلمات سر المستخدمين (password_demo/pin نص صريح) وبيانات العملاء
--     والطلبات. أي شخص معه رابط السيستم يستطيع قراءتها من REST API
--     مباشرة. لا يمكن تضييق القراءة لما تحتاجه صفحة طلب العميل فقط
--     (منيو/أحجام/إضافات/مناطق/إعدادات) دون كسر الكاشير الحالي، لأن
--     الكاشير وصفحة العميل والمهاجم كلهم نفس دور anon.
--   - كذلك الكتابة المسموحة للواجهة (إنشاء طلب، تعديل سعر، تعديل
--     مستخدم...) يستطيع أي شخص تنفيذها من REST مباشرة بنفس المفتاح؛
--     الحرّاس هنا يمنعون التدمير الجماعي والعبث غير المتسق، ولا
--     يميّزون الموظف من الغريب ولا مطعمًا من آخر تمييزًا حقيقيًا
--     (معرّفات المطاعم نفسها مقروءة).
--   - العزل الحقيقي بين المطاعم يحتاج Supabase Auth + JWT claims
--     (tenant_id/branch_id/role في app_metadata) وسياسات authenticated
--     مقيدة بالمطعم، و anon للمنيو العام وطلب العميل عبر RPC فقط.
--     الخطة الدقيقة وتعديلات الواجهة المطلوبة في آخر الملف.
--   باختصار: هذا الملف يحوّل "كل شيء مفتوح بما فيه المسح الكامل"
--   إلى "أقل صلاحيات تشغّل الواجهة الحالية + حرّاس اتساق"، وهو حد
--   ما يمكن دون Auth ودون كسر السيستم.
--
-- جداول v2026-12-29.10 الإضافية (migration-2026-12-29-phase2.sql:
-- order_channels, held_orders, refunds, gift_cards, ... إلخ 11 جدولًا):
-- القسم 1.5 يشددها بنفس الأسلوب إن وُجدت (refunds والسجلات المالية
-- إضافة فقط، لا حذف لبطاقات الهدايا...). ترتيب التشغيل: شغّل
-- phase2 أولًا ثم هذا الملف — أو أعد تشغيل هذا الملف بعده، فهو
-- idempotent. إن شُغّل هذا الملف قبل phase2 ثم phase2 بعده، تبقى
-- جداول phase2 على demo_all_access حتى إعادة تشغيل هذا الملف.
-- =====================================================================


-- =====================================================================
-- القسم 1: السياسات والصلاحيات والحرّاس (معاملة واحدة)
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1.1 إصلاح قيد حالة التوصيل: الواجهة تستخدم 'picked_up'
-- ---------------------------------------------------------------------
do $$
declare v_con text;
begin
  select conname into v_con
  from pg_constraint
  where conrelid = 'public.deliveries'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%status%';
  if v_con is not null then
    execute format('alter table public.deliveries drop constraint %I', v_con);
  end if;
  alter table public.deliveries
    add constraint deliveries_status_check
    check (status in ('pending','assigned','picked_up','out_for_delivery',
                      'delivered','failed','returned'));
end $$;

-- ---------------------------------------------------------------------
-- 1.2 مصفوفة الصلاحيات حسب استخدام الواجهة الفعلي
--     select: كل الجداول (الكاشير يجلبها كلها قبل تسجيل الدخول)
--     insert: 33 جدولًا — ممنوع tenants/branches/kitchen_stations
--     update: 18 جدولًا — الباقي إضافة/حذف فقط أو قراءة فقط
--     delete: 14 جدولًا — الباقي لا حذف من المتصفح إطلاقًا
--     authenticated = نفس anon مؤقتًا (لا يوجد Auth بعد؛ عند تفعيله
--     تُستبدل سياسات authenticated بنسخة مقيدة بالمطعم — آخر الملف).
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  all_tables text[] := array[
    'tenants','branches','app_users','categories','menu_items',
    'item_variants','modifier_groups','modifiers','item_modifier_groups',
    'dining_areas','dining_tables','customers','customer_addresses',
    'orders','order_items','order_item_modifiers','payments',
    'kitchen_stations','ingredients','recipes','recipe_lines',
    'stock_movements','suppliers','purchase_orders','purchase_order_items',
    'drivers','delivery_zones','deliveries','reservations',
    'waitlist_entries','shifts','cash_movements','coupons','expenses',
    'settings','audit_logs'];
  insert_tables text[] := array[
    'app_users','categories','menu_items','item_variants','modifier_groups',
    'modifiers','item_modifier_groups','dining_areas','dining_tables',
    'customers','customer_addresses','orders','order_items',
    'order_item_modifiers','payments','ingredients','recipes','recipe_lines',
    'stock_movements','suppliers','purchase_orders','purchase_order_items',
    'drivers','delivery_zones','deliveries','reservations',
    'waitlist_entries','shifts','cash_movements','coupons','expenses',
    'settings','audit_logs'];
  update_tables text[] := array[
    'app_users','categories','menu_items','dining_tables','customers',
    'orders','order_items','ingredients','suppliers','purchase_orders',
    'drivers','delivery_zones','deliveries','reservations',
    'waitlist_entries','shifts','coupons','settings'];
  delete_tables text[] := array[
    'app_users','categories','menu_items','item_variants',
    'item_modifier_groups','dining_tables','customers','order_items',
    'order_item_modifiers','ingredients','recipe_lines','suppliers',
    'coupons','expenses'];
begin
  foreach t in array all_tables loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists demo_all_access on public.%I', t);
    execute format('drop policy if exists rls_select on public.%I', t);
    execute format('drop policy if exists rls_insert on public.%I', t);
    execute format('drop policy if exists rls_update on public.%I', t);
    execute format('drop policy if exists rls_delete on public.%I', t);
    -- سحب أي صلاحيات قديمة ثم منح الحد الأدنى فقط (دفاع مزدوج مع RLS)
    execute format(
      'revoke all on table public.%I from public, anon, authenticated', t);
    execute format(
      'grant select on table public.%I to anon, authenticated', t);
    execute format(
      'create policy rls_select on public.%I '
      'for select to anon, authenticated using (true)', t);
    if t = any (insert_tables) then
      execute format(
        'grant insert on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_insert on public.%I '
        'for insert to anon, authenticated with check (true)', t);
    end if;
    if t = any (update_tables) then
      execute format(
        'grant update on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_update on public.%I '
        'for update to anon, authenticated using (true) with check (true)', t);
    end if;
    if t = any (delete_tables) then
      execute format(
        'grant delete on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_delete on public.%I '
        'for delete to anon, authenticated using (true)', t);
    end if;
  end loop;
end $$;

-- تسلسل أرقام الطلبات (إن وُجد من migration الترقيم): استخدام فقط،
-- لا قراءة ولا setval من المتصفح.
do $$
begin
  if to_regclass('public.order_number_seq') is not null then
    revoke all on sequence public.order_number_seq
      from public, anon, authenticated;
    grant usage on sequence public.order_number_seq
      to anon, authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1.3 دوال الحرّاس
--     كل الحرّاس تعمل فقط على كتابة anon/authenticated (المتصفح).
--     كتابة المالك من SQL Editor (postgres) و service_role لا تتأثر،
--     حتى تظل الصيانة وإعادة زرع البيانات التجريبية ممكنة.
--     وتتجاهل العمليات المتسلسلة من مفاتيح خارجية (pg_trigger_depth>1)
--     مثل تصفير customer_id عند حذف عميل.
-- ---------------------------------------------------------------------

-- منع العمليات الجماعية في طلب REST واحد (الواجهة تكتب صفًا صفًا؛
-- الإضافة الجماعية الوحيدة هي بنود طلب العميل في مصفوفة واحدة).
create or replace function public.guard_row_cap()
returns trigger
language plpgsql
as $$
declare
  v_key text;
  v_count int;
  v_limit int := TG_ARGV[0]::int;
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return coalesce(new, old);
  end if;
  v_key := 'restaurant_guard.' || TG_TABLE_NAME || '_' || lower(TG_OP);
  v_count := coalesce(nullif(current_setting(v_key, true), '')::int, 0) + 1;
  perform set_config(v_key, v_count::text, true);
  if v_count > v_limit then
    raise exception 'RLS guard: عملية جماعية مرفوضة على % (% صف في طلب واحد، الحد %)',
      TG_TABLE_NAME, v_count, v_limit using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

-- أعمدة الهوية ثابتة بالتعديل (لا نقل صف بين مطاعم/فروع/طلبات).
create or replace function public.guard_immutable()
returns trigger
language plpgsql
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_col text;
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return new;
  end if;
  foreach v_col in array array['id','created_at'] || TG_ARGV loop
    if (v_old ? v_col)
       and (v_new -> v_col) is distinct from (v_old -> v_col) then
      raise exception 'RLS guard: العمود % في جدول % ثابت ولا يتغير بالتعديل',
        v_col, TG_TABLE_NAME using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

-- اتساق وحدود عامة لباقي الجداول القابلة للكتابة.
create or replace function public.guard_write()
returns trigger
language plpgsql
as $$
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return new;
  end if;

  if TG_TABLE_NAME = 'app_users' then
    if new.branch_id is not null and not exists (
      select 1 from public.branches b
      where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: فرع المستخدم ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if length(trim(coalesce(new.username,''))) < 2
       or length(coalesce(new.password_demo,'')) < 4 then
      raise exception 'RLS guard: اسم مستخدم أو كلمة سر قصيرة جدًا'
        using errcode = '42501';
    end if;
    if TG_OP = 'UPDATE' and old.role = 'admin' and old.is_active
       and (new.role <> 'admin' or not new.is_active)
       and not exists (
         select 1 from public.app_users u
         where u.tenant_id = old.tenant_id and u.id <> old.id
           and u.role = 'admin' and u.is_active) then
      raise exception 'RLS guard: لا يمكن تعطيل أو تخفيض آخر مدير نشط في المطعم'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'categories' then
    if length(trim(coalesce(new.name,''))) = 0 then
      raise exception 'RLS guard: اسم التصنيف فارغ' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'menu_items' then
    if new.category_id is not null and not exists (
      select 1 from public.categories c
      where c.id = new.category_id and c.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: تصنيف الصنف ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if new.price > 1000000 then
      raise exception 'RLS guard: سعر صنف غير معقول' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'item_variants' then
    if new.price > 1000000 then
      raise exception 'RLS guard: سعر حجم غير معقول' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'modifier_groups' then
    if new.min_select > new.max_select or new.max_select > 50 then
      raise exception 'RLS guard: حدود اختيار الإضافات غير منطقية'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'modifiers' then
    if new.price > 1000000 then
      raise exception 'RLS guard: سعر إضافة غير معقول' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'item_modifier_groups' then
    if not exists (
      select 1 from public.menu_items i
      join public.modifier_groups g on g.tenant_id = i.tenant_id
      where i.id = new.item_id and g.id = new.group_id) then
      raise exception 'RLS guard: مجموعة الإضافات ليست من مطعم الصنف'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'dining_tables' then
    if new.area_id is not null and not exists (
      select 1 from public.dining_areas a
      where a.id = new.area_id and a.branch_id = new.branch_id) then
      raise exception 'RLS guard: منطقة الطاولة ليست من نفس الفرع'
        using errcode = '42501';
    end if;
    if new.capacity > 100 then
      raise exception 'RLS guard: سعة طاولة غير معقولة' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'delivery_zones' then
    if new.fee > 100000 or new.min_order > 1000000 then
      raise exception 'RLS guard: رسوم أو حد أدنى لمنطقة توصيل غير معقول'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'drivers' then
    if new.user_id is not null and not exists (
      select 1 from public.app_users u
      join public.branches b on b.tenant_id = u.tenant_id
      where u.id = new.user_id and b.id = new.branch_id) then
      raise exception 'RLS guard: مستخدم الطيار ليس من مطعم الفرع'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'customers' then
    if new.loyalty_points < 0 or new.loyalty_points > 10000000
       or new.credit_balance < 0 or new.credit_balance > 10000000
       or new.credit_limit < 0 or new.credit_limit > 10000000 then
      raise exception 'RLS guard: نقاط أو رصيد آجل للعميل خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'customer_addresses' then
    if new.zone_id is not null and not exists (
      select 1 from public.delivery_zones z
      join public.branches b on b.id = z.branch_id
      join public.customers c on c.tenant_id = b.tenant_id
      where z.id = new.zone_id and c.id = new.customer_id) then
      raise exception 'RLS guard: منطقة عنوان العميل ليست من مطعمه'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'ingredients' then
    if new.cost_per_unit < 0 or new.cost_per_unit > 1000000
       or abs(new.stock_qty) > 10000000 or new.low_threshold < 0 then
      raise exception 'RLS guard: كمية أو تكلفة مكوّن خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'recipe_lines' then
    if not exists (
      select 1 from public.recipes r
      join public.menu_items i on i.id = r.item_id
      join public.ingredients g on g.tenant_id = i.tenant_id
      where r.id = new.recipe_id and g.id = new.ingredient_id) then
      raise exception 'RLS guard: مكوّن الوصفة ليس من مطعم الصنف'
        using errcode = '42501';
    end if;
    if new.qty > 10000 then
      raise exception 'RLS guard: كمية وصفة غير معقولة' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'suppliers' then
    if abs(new.balance) > 10000000 then
      raise exception 'RLS guard: رصيد مورد خارج الحدود' using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'purchase_orders' then
    if new.supplier_id is not null and not exists (
      select 1 from public.suppliers s
      join public.branches b on b.tenant_id = s.tenant_id
      where s.id = new.supplier_id and b.id = new.branch_id) then
      raise exception 'RLS guard: مورد أمر الشراء ليس من مطعم الفرع'
        using errcode = '42501';
    end if;
    if new.total < 0 or new.total > 10000000 then
      raise exception 'RLS guard: إجمالي أمر شراء خارج الحدود'
        using errcode = '42501';
    end if;
    if TG_OP = 'UPDATE' and old.status in ('received','cancelled')
       and new.status is distinct from old.status then
      raise exception 'RLS guard: أمر شراء مستلم/ملغي لا تتغير حالته'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'purchase_order_items' then
    if new.ingredient_id is not null and not exists (
      select 1 from public.purchase_orders po
      join public.branches b on b.id = po.branch_id
      join public.ingredients g on g.tenant_id = b.tenant_id
      where po.id = new.po_id and g.id = new.ingredient_id) then
      raise exception 'RLS guard: مكوّن أمر الشراء ليس من مطعم الفرع'
        using errcode = '42501';
    end if;
    if new.qty > 100000 or new.unit_cost < 0 or new.unit_cost > 1000000 then
      raise exception 'RLS guard: كمية أو تكلفة بند شراء خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'order_items' then
    if new.item_id is not null and not exists (
      select 1 from public.orders o
      join public.menu_items i on i.tenant_id = o.tenant_id
      where o.id = new.order_id and i.id = new.item_id) then
      raise exception 'RLS guard: صنف الطلب ليس من مطعم الطلب'
        using errcode = '42501';
    end if;
    if new.variant_id is not null and not exists (
      select 1 from public.item_variants v
      where v.id = new.variant_id and v.item_id = new.item_id) then
      raise exception 'RLS guard: حجم الصنف لا يخص هذا الصنف'
        using errcode = '42501';
    end if;
    if new.qty > 1000 or new.unit_price < 0 or new.unit_price > 1000000
       or new.line_total < 0 or new.line_total > 10000000 then
      raise exception 'RLS guard: كمية أو سعر بند طلب خارج الحدود'
        using errcode = '42501';
    end if;
    if TG_OP = 'INSERT' and exists (
      select 1 from public.orders o
      where o.id = new.order_id and o.status in ('completed','cancelled')) then
      raise exception 'RLS guard: لا إضافة بنود لطلب مكتمل أو ملغي'
        using errcode = '42501';
    end if;
    if TG_OP = 'UPDATE' and exists (
      select 1 from public.orders o
      where o.id = new.order_id and o.status in ('completed','cancelled'))
       and (new.qty is distinct from old.qty
         or new.unit_price is distinct from old.unit_price
         or new.line_total is distinct from old.line_total
         or new.item_id is distinct from old.item_id) then
      raise exception 'RLS guard: بنود طلب مكتمل/ملغي لا تُعدّل ماليًا'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'order_item_modifiers' then
    if new.modifier_id is not null and not exists (
      select 1 from public.order_items oi
      join public.orders o on o.id = oi.order_id
      join public.modifiers m on true
      join public.modifier_groups g
        on g.id = m.group_id and g.tenant_id = o.tenant_id
      where oi.id = new.order_item_id and m.id = new.modifier_id) then
      raise exception 'RLS guard: إضافة البند ليست من مطعم الطلب'
        using errcode = '42501';
    end if;
    if new.price < 0 or new.price > 1000000 or new.qty > 1000 then
      raise exception 'RLS guard: سعر أو كمية إضافة خارج الحدود'
        using errcode = '42501';
    end if;
    if TG_OP = 'INSERT' and exists (
      select 1 from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where oi.id = new.order_item_id
        and o.status in ('completed','cancelled')) then
      raise exception 'RLS guard: لا إضافة إضافات لطلب مكتمل أو ملغي'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'deliveries' then
    if new.driver_id is not null and not exists (
      select 1 from public.orders o
      join public.drivers d on d.branch_id = o.branch_id
      where o.id = new.order_id and d.id = new.driver_id) then
      raise exception 'RLS guard: طيار التوصيل ليس من فرع الطلب'
        using errcode = '42501';
    end if;
    if new.cash_to_collect < 0 or new.cash_to_collect > 10000000
       or new.cash_collected < 0 or new.cash_collected > 10000000 then
      raise exception 'RLS guard: مبالغ تحصيل التوصيل خارج الحدود'
        using errcode = '42501';
    end if;
    if TG_OP = 'INSERT'
       and new.cash_collected > new.cash_to_collect + 0.01 then
      raise exception 'RLS guard: المحصّل أكبر من المطلوب تحصيله'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'reservations' then
    if new.table_id is not null and not exists (
      select 1 from public.dining_tables t
      where t.id = new.table_id and t.branch_id = new.branch_id) then
      raise exception 'RLS guard: طاولة الحجز ليست من نفس الفرع'
        using errcode = '42501';
    end if;
    if new.party_size > 500 then
      raise exception 'RLS guard: عدد أفراد حجز غير معقول'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'coupons' then
    if new.value < 0 or new.value > 1000000
       or (new.discount_type = 'percent' and new.value > 100)
       or new.min_order < 0 or new.min_order > 1000000 then
      raise exception 'RLS guard: قيمة كوبون خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'settings' then
    if new.branch_id is not null and not exists (
      select 1 from public.branches b
      where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: فرع الإعدادات ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if new.tax_rate < 0 or new.tax_rate > 100
       or new.service_rate < 0 or new.service_rate > 100 then
      raise exception 'RLS guard: نسبة ضريبة/خدمة خارج 0..100'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'cash_movements' then
    if new.amount <= 0 or new.amount > 10000000 then
      raise exception 'RLS guard: مبلغ حركة خزنة غير صالح'
        using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.shifts s
      where s.id = new.shift_id and s.status = 'open') then
      raise exception 'RLS guard: حركة خزنة على وردية غير مفتوحة'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'expenses' then
    if new.amount <= 0 or new.amount > 10000000 then
      raise exception 'RLS guard: مبلغ مصروف غير صالح' using errcode = '42501';
    end if;
    if new.shift_id is not null and not exists (
      select 1 from public.shifts s
      where s.id = new.shift_id and s.branch_id = new.branch_id) then
      raise exception 'RLS guard: وردية المصروف ليست من نفس الفرع'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'stock_movements' then
    if not exists (
      select 1 from public.branches b
      join public.ingredients g on g.tenant_id = b.tenant_id
      where b.id = new.branch_id and g.id = new.ingredient_id) then
      raise exception 'RLS guard: مكوّن حركة المخزون ليس من مطعم الفرع'
        using errcode = '42501';
    end if;
    if new.qty = 0 or abs(new.qty) > 1000000 then
      raise exception 'RLS guard: كمية حركة مخزون غير صالحة'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'order_channels' then
    if new.branch_id is not null and not exists (
      select 1 from public.branches b
      where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: فرع قناة الطلبات ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if new.commission_rate < 0 or new.commission_rate > 100 then
      raise exception 'RLS guard: نسبة عمولة خارج 0..100'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'order_channel_links' then
    if not exists (
      select 1 from public.orders o
      join public.order_channels c on c.tenant_id = o.tenant_id
      where o.id = new.order_id and c.id = new.channel_id) then
      raise exception 'RLS guard: قناة الطلب ليست من مطعم الطلب'
        using errcode = '42501';
    end if;
    if new.commission_rate < 0 or new.commission_rate > 100
       or new.commission_amount < 0 or new.commission_amount > 10000000 then
      raise exception 'RLS guard: عمولة قناة خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'held_orders' then
    if new.branch_id is not null and not exists (
      select 1 from public.branches b
      where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: فرع الطلب المعلق ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if length(new.cart::text) > 100000 then
      raise exception 'RLS guard: سلة طلب معلق كبيرة جدًا'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'refunds' then
    if not exists (
      select 1 from public.orders o
      where o.id = new.order_id and o.tenant_id = new.tenant_id
        and (new.branch_id is null or o.branch_id = new.branch_id)) then
      raise exception 'RLS guard: طلب الاسترجاع ليس من نفس المطعم/الفرع'
        using errcode = '42501';
    end if;
    if new.amount <= 0 or new.amount > 10000000 then
      raise exception 'RLS guard: مبلغ استرجاع غير صالح'
        using errcode = '42501';
    end if;
    if new.amount > coalesce((
        select o.paid - coalesce((
          select sum(r.amount) from public.refunds r
          where r.order_id = o.id), 0)
        from public.orders o where o.id = new.order_id), 0) + 0.01 then
      raise exception 'RLS guard: الاسترجاع أكبر من المدفوع المتبقي للطلب'
        using errcode = '42501';
    end if;
    if new.shift_id is not null and not exists (
      select 1 from public.shifts s
      join public.orders o on o.branch_id = s.branch_id
      where s.id = new.shift_id and o.id = new.order_id
        and s.status = 'open') then
      raise exception 'RLS guard: وردية الاسترجاع ليست مفتوحة أو ليست من فرع الطلب'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'gift_cards' then
    if new.initial_balance < 0 or new.initial_balance > 1000000
       or new.balance < 0 or new.balance > new.initial_balance then
      raise exception 'RLS guard: رصيد بطاقة هدية خارج الحدود'
        using errcode = '42501';
    end if;
    if TG_OP = 'UPDATE' and new.balance > old.balance + 0.01 then
      raise exception 'RLS guard: رصيد بطاقة الهدية لا يزيد بالتعديل'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'gift_card_ledger' then
    if abs(new.amount) > 1000000 or new.balance_after < 0
       or new.balance_after > 1000000 then
      raise exception 'RLS guard: حركة بطاقة هدية خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'loyalty_ledger' then
    if not exists (
      select 1 from public.customers c
      where c.id = new.customer_id and c.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: عميل نقاط الولاء ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if abs(new.points) > 1000000 then
      raise exception 'RLS guard: نقاط ولاء خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'stock_counts' then
    if new.user_id is not null and not exists (
      select 1 from public.app_users u
      join public.branches b on b.tenant_id = u.tenant_id
      where u.id = new.user_id and b.id = new.branch_id) then
      raise exception 'RLS guard: مستخدم الجرد ليس من مطعم الفرع'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'stock_count_items' then
    if not exists (
      select 1 from public.stock_counts sc
      join public.branches b on b.id = sc.branch_id
      join public.ingredients g on g.tenant_id = b.tenant_id
      where sc.id = new.count_id and g.id = new.ingredient_id) then
      raise exception 'RLS guard: مكوّن الجرد ليس من مطعم الفرع'
        using errcode = '42501';
    end if;
    if abs(new.system_qty) > 10000000 or abs(new.counted_qty) > 10000000
       or new.unit_cost < 0 or new.unit_cost > 1000000 then
      raise exception 'RLS guard: كميات جرد خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'coupon_redemptions' then
    if not exists (
      select 1 from public.coupons c
      where c.id = new.coupon_id and c.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: كوبون الاستخدام ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if new.discount_amount < 0 or new.discount_amount > 1000000 then
      raise exception 'RLS guard: مبلغ خصم كوبون خارج الحدود'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'app_settings' then
    if new.branch_id is not null and not exists (
      select 1 from public.branches b
      where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
      raise exception 'RLS guard: فرع الإعدادات الإضافية ليس من نفس المطعم'
        using errcode = '42501';
    end if;
    if length(trim(coalesce(new.key,''))) = 0 or length(new.key) > 100
       or length(coalesce(new.value,'')) > 5000 then
      raise exception 'RLS guard: إعداد إضافي غير صالح'
        using errcode = '42501';
    end if;

  elsif TG_TABLE_NAME = 'audit_logs' then
    if length(trim(coalesce(new.action,''))) = 0
       or length(new.action) > 100
       or length(coalesce(new.details,'')) > 2000 then
      raise exception 'RLS guard: سجل تدقيق غير صالح' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

-- حارس الطلبات: اتساق الفرع/المطعم + سلامة المبالغ والحالة.
create or replace function public.guard_orders()
returns trigger
language plpgsql
as $$
declare
  v_paid_sum numeric;
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return new;
  end if;

  if not exists (
    select 1 from public.branches b
    where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
    raise exception 'RLS guard: فرع الطلب ليس من نفس المطعم'
      using errcode = '42501';
  end if;
  if new.table_id is not null and not exists (
    select 1 from public.dining_tables t
    where t.id = new.table_id and t.branch_id = new.branch_id) then
    raise exception 'RLS guard: طاولة الطلب ليست من نفس الفرع'
      using errcode = '42501';
  end if;
  if new.zone_id is not null and not exists (
    select 1 from public.delivery_zones z
    where z.id = new.zone_id and z.branch_id = new.branch_id) then
    raise exception 'RLS guard: منطقة توصيل الطلب ليست من نفس الفرع'
      using errcode = '42501';
  end if;
  if new.driver_id is not null and not exists (
    select 1 from public.drivers d
    where d.id = new.driver_id and d.branch_id = new.branch_id) then
    raise exception 'RLS guard: طيار الطلب ليس من نفس الفرع'
      using errcode = '42501';
  end if;
  if new.customer_id is not null and not exists (
    select 1 from public.customers c
    where c.id = new.customer_id and c.tenant_id = new.tenant_id) then
    raise exception 'RLS guard: عميل الطلب ليس من نفس المطعم'
      using errcode = '42501';
  end if;
  if new.subtotal < 0 or new.discount < 0 or new.service_charge < 0
     or new.tax < 0 or new.delivery_fee < 0 or new.total < 0
     or new.paid < 0 or new.total > 10000000 then
    raise exception 'RLS guard: مبالغ طلب سالبة أو خارج الحدود'
      using errcode = '42501';
  end if;

  if TG_OP = 'INSERT' then
    if new.paid <> 0 then
      raise exception 'RLS guard: الطلب الجديد يبدأ بمدفوع صفر (الدفع يُسجل في payments)'
        using errcode = '42501';
    end if;
    if new.status not in ('new','accepted','preparing','ready') then
      raise exception 'RLS guard: حالة بداية طلب غير مسموحة (%)', new.status
        using errcode = '42501';
    end if;
  end if;

  -- معادلة الإجمالي تُفحص عند الإنشاء وعند أي تعديل مالي
  -- (تغيير الحالة وحده لا يُعطّل طلبًا قديمًا غير متسق).
  if TG_OP = 'INSERT'
     or new.subtotal is distinct from old.subtotal
     or new.discount is distinct from old.discount
     or new.service_charge is distinct from old.service_charge
     or new.tax is distinct from old.tax
     or new.delivery_fee is distinct from old.delivery_fee
     or new.total is distinct from old.total
     or new.paid is distinct from old.paid then
    if new.discount > new.subtotal + 0.01 then
      raise exception 'RLS guard: الخصم أكبر من المجموع الفرعي'
        using errcode = '42501';
    end if;
    if abs(new.total - (new.subtotal - new.discount + new.service_charge
                        + new.tax + new.delivery_fee)) > 0.02 then
      raise exception 'RLS guard: إجمالي الطلب لا يساوي مجموع بنوده'
        using errcode = '42501';
    end if;
    if new.paid > new.total + 0.01 then
      raise exception 'RLS guard: المدفوع أكبر من إجمالي الطلب'
        using errcode = '42501';
    end if;
  end if;

  if TG_OP = 'UPDATE' then
    if old.order_number is not null
       and new.order_number is distinct from old.order_number then
      raise exception 'RLS guard: رقم الطلب لا يتغير بعد تخصيصه'
        using errcode = '42501';
    end if;
    if old.status = 'cancelled' and new.status is distinct from old.status then
      raise exception 'RLS guard: طلب ملغي لا تعود حالته للعمل'
        using errcode = '42501';
    end if;
    if old.status in ('completed','cancelled')
       and (new.subtotal is distinct from old.subtotal
         or new.discount is distinct from old.discount
         or new.service_charge is distinct from old.service_charge
         or new.tax is distinct from old.tax
         or new.delivery_fee is distinct from old.delivery_fee
         or new.total is distinct from old.total) then
      raise exception 'RLS guard: مبالغ طلب مكتمل/ملغي لا تُعدّل'
        using errcode = '42501';
    end if;
    if new.paid < old.paid - 0.01 then
      raise exception 'RLS guard: المدفوع لا يقل (الاسترجاع يُسجل في refunds)'
        using errcode = '42501';
    end if;
    if new.paid > old.paid + 0.01 then
      select coalesce(sum(amount), 0) into v_paid_sum
      from public.payments where order_id = new.id;
      if new.paid > v_paid_sum + 0.01 then
        raise exception 'RLS guard: زيادة المدفوع أكبر من المدفوعات المسجلة'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- حارس المدفوعات: إضافة فقط، لا تتجاوز المتبقي، وردية مفتوحة من نفس الفرع.
create or replace function public.guard_payments()
returns trigger
language plpgsql
as $$
declare
  v_order public.orders%rowtype;
  v_paid_sum numeric;
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return new;
  end if;
  select * into v_order from public.orders where id = new.order_id;
  if not found then
    raise exception 'RLS guard: دفع لطلب غير موجود' using errcode = '42501';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'RLS guard: لا دفع على طلب ملغي' using errcode = '42501';
  end if;
  if new.amount <= 0 or new.amount > 10000000 then
    raise exception 'RLS guard: مبلغ دفع غير صالح' using errcode = '42501';
  end if;
  select coalesce(sum(amount), 0) into v_paid_sum
  from public.payments where order_id = new.order_id;
  if v_paid_sum + new.amount > v_order.total + 0.01 then
    raise exception 'RLS guard: الدفع يتجاوز المتبقي على الطلب'
      using errcode = '42501';
  end if;
  if new.shift_id is not null and not exists (
    select 1 from public.shifts s
    where s.id = new.shift_id and s.branch_id = v_order.branch_id
      and s.status = 'open') then
    raise exception 'RLS guard: وردية الدفع ليست مفتوحة أو ليست من فرع الطلب'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- حارس الورديات: فتح واحدة لكل فرع، والمقفولة لا تُلمس.
create or replace function public.guard_shifts()
returns trigger
language plpgsql
as $$
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return new;
  end if;
  if new.user_id is not null and not exists (
    select 1 from public.app_users u
    join public.branches b on b.tenant_id = u.tenant_id
    where u.id = new.user_id and b.id = new.branch_id) then
    raise exception 'RLS guard: مستخدم الوردية ليس من مطعم الفرع'
      using errcode = '42501';
  end if;
  if new.opening_float < 0 or new.opening_float > 10000000 then
    raise exception 'RLS guard: عهدة وردية خارج الحدود' using errcode = '42501';
  end if;
  if TG_OP = 'INSERT' then
    if new.status <> 'open' then
      raise exception 'RLS guard: الوردية تُنشأ مفتوحة فقط'
        using errcode = '42501';
    end if;
    if exists (
      select 1 from public.shifts s
      where s.branch_id = new.branch_id and s.status = 'open') then
      raise exception 'RLS guard: توجد وردية مفتوحة بالفعل لهذا الفرع'
        using errcode = '42501';
    end if;
  else
    if old.status = 'closed' then
      raise exception 'RLS guard: وردية مقفولة لا تُعدّل ولا تُفتح من جديد'
        using errcode = '42501';
    end if;
    if new.status = 'closed'
       and (new.counted_cash is null or new.counted_cash < 0
            or new.closed_at is null) then
      raise exception 'RLS guard: إغلاق الوردية يحتاج كاشًا معدودًا ووقت إغلاق'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- حارس حذف خاص: آخر مدير، طاولة عليها طلب مفتوح، مكوّن له تاريخ،
-- بنود طلب مكتمل/ملغي، مصروف ورديته مقفولة.
create or replace function public.guard_delete()
returns trigger
language plpgsql
as $$
begin
  if current_user not in ('anon','authenticated')
     or pg_trigger_depth() > 1 then
    return old;
  end if;

  if TG_TABLE_NAME = 'app_users' then
    if old.role = 'admin' and old.is_active and not exists (
      select 1 from public.app_users u
      where u.tenant_id = old.tenant_id and u.id <> old.id
        and u.role = 'admin' and u.is_active) then
      raise exception 'RLS guard: لا يمكن حذف آخر مدير نشط في المطعم'
        using errcode = '42501';
    end if;
  elsif TG_TABLE_NAME = 'dining_tables' then
    if exists (
      select 1 from public.orders o
      where o.table_id = old.id
        and o.status not in ('completed','cancelled')) then
      raise exception 'RLS guard: طاولة عليها طلب مفتوح لا تُحذف'
        using errcode = '42501';
    end if;
  elsif TG_TABLE_NAME = 'ingredients' then
    if exists (select 1 from public.stock_movements m
               where m.ingredient_id = old.id)
       or exists (select 1 from public.recipe_lines rl
                  where rl.ingredient_id = old.id) then
      raise exception 'RLS guard: مكوّن له حركات مخزون أو وصفة لا يُحذف (عطّله بدلًا من حذفه)'
        using errcode = '42501';
    end if;
  elsif TG_TABLE_NAME = 'order_items' then
    if exists (
      select 1 from public.orders o
      where o.id = old.order_id and o.status in ('completed','cancelled')) then
      raise exception 'RLS guard: بنود طلب مكتمل/ملغي لا تُحذف'
        using errcode = '42501';
    end if;
  elsif TG_TABLE_NAME = 'order_item_modifiers' then
    if exists (
      select 1 from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where oi.id = old.order_item_id
        and o.status in ('completed','cancelled')) then
      raise exception 'RLS guard: إضافات بنود طلب مكتمل/ملغي لا تُحذف'
        using errcode = '42501';
    end if;
  elsif TG_TABLE_NAME = 'expenses' then
    if old.shift_id is not null and exists (
      select 1 from public.shifts s
      where s.id = old.shift_id and s.status = 'closed') then
      raise exception 'RLS guard: مصروف ورديته مقفولة لا يُحذف'
        using errcode = '42501';
    end if;
  end if;

  return old;
end;
$$;

-- دوال الحرّاس ليست API عامة.
revoke execute on function public.guard_row_cap()
  from public, anon, authenticated;
revoke execute on function public.guard_immutable()
  from public, anon, authenticated;
revoke execute on function public.guard_write()
  from public, anon, authenticated;
revoke execute on function public.guard_orders()
  from public, anon, authenticated;
revoke execute on function public.guard_payments()
  from public, anon, authenticated;
revoke execute on function public.guard_shifts()
  from public, anon, authenticated;
revoke execute on function public.guard_delete()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1.4 تركيب الحرّاس على الجداول
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  insert_tables text[] := array[
    'app_users','categories','menu_items','item_variants','modifier_groups',
    'modifiers','item_modifier_groups','dining_areas','dining_tables',
    'customers','customer_addresses','orders','order_items',
    'order_item_modifiers','payments','ingredients','recipes','recipe_lines',
    'stock_movements','suppliers','purchase_orders','purchase_order_items',
    'drivers','delivery_zones','deliveries','reservations',
    'waitlist_entries','shifts','cash_movements','coupons','expenses',
    'settings','audit_logs'];
  update_tables text[] := array[
    'app_users','categories','menu_items','dining_tables','customers',
    'orders','order_items','ingredients','suppliers','purchase_orders',
    'drivers','delivery_zones','deliveries','reservations',
    'waitlist_entries','shifts','coupons','settings'];
  delete_tables text[] := array[
    'app_users','categories','menu_items','item_variants',
    'item_modifier_groups','dining_tables','customers','order_items',
    'order_item_modifiers','ingredients','recipe_lines','suppliers',
    'coupons','expenses'];
  write_tables text[] := array[
    'app_users','categories','menu_items','item_variants','modifier_groups',
    'modifiers','item_modifier_groups','dining_tables','delivery_zones',
    'drivers','customers','customer_addresses','ingredients','recipe_lines',
    'suppliers','purchase_orders','purchase_order_items','order_items',
    'order_item_modifiers','deliveries','reservations','coupons','settings',
    'cash_movements','expenses','stock_movements','audit_logs'];
  delete_guard_tables text[] := array[
    'app_users','dining_tables','ingredients','order_items',
    'order_item_modifiers','expenses'];
  r record;
begin
  foreach t in array insert_tables loop
    execute format('drop trigger if exists guard_cap_insert on public.%I', t);
    execute format(
      'create trigger guard_cap_insert before insert on public.%I '
      'for each row execute function public.guard_row_cap(''100'')', t);
  end loop;
  foreach t in array update_tables loop
    execute format('drop trigger if exists guard_cap_update on public.%I', t);
    execute format(
      'create trigger guard_cap_update before update on public.%I '
      'for each row execute function public.guard_row_cap(''5'')', t);
  end loop;
  foreach t in array delete_tables loop
    execute format('drop trigger if exists guard_cap_delete on public.%I', t);
    execute format(
      'create trigger guard_cap_delete before delete on public.%I '
      'for each row execute function public.guard_row_cap(''5'')', t);
  end loop;

  -- أعمدة هوية ثابتة لكل جدول قابل للتعديل (إضافة إلى id/created_at)
  for r in
    select * from (values
      ('app_users','tenant_id'),
      ('categories','tenant_id'),
      ('menu_items','tenant_id'),
      ('dining_tables','branch_id'),
      ('customers','tenant_id'),
      ('orders','tenant_id,branch_id,channel'),
      ('order_items','order_id'),
      ('ingredients','tenant_id'),
      ('suppliers','tenant_id'),
      ('purchase_orders','branch_id'),
      ('drivers','branch_id'),
      ('delivery_zones','branch_id'),
      ('deliveries','order_id'),
      ('reservations','branch_id'),
      ('waitlist_entries','branch_id'),
      ('shifts','branch_id,user_id,opening_float,opened_at'),
      ('coupons','tenant_id'),
      ('settings','tenant_id,branch_id')
    ) as v(tbl, cols)
  loop
    execute format('drop trigger if exists guard_immutable on public.%I',
                   r.tbl);
    execute format(
      'create trigger guard_immutable before update on public.%I '
      'for each row execute function public.guard_immutable(%s)',
      r.tbl,
      (select string_agg(quote_literal(c), ',')
       from unnest(string_to_array(r.cols, ',')) as c));
  end loop;

  foreach t in array write_tables loop
    execute format('drop trigger if exists guard_write on public.%I', t);
    if t = any (update_tables) then
      execute format(
        'create trigger guard_write before insert or update on public.%I '
        'for each row execute function public.guard_write()', t);
    else
      execute format(
        'create trigger guard_write before insert on public.%I '
        'for each row execute function public.guard_write()', t);
    end if;
  end loop;

  foreach t in array delete_guard_tables loop
    execute format('drop trigger if exists guard_delete on public.%I', t);
    execute format(
      'create trigger guard_delete before delete on public.%I '
      'for each row execute function public.guard_delete()', t);
  end loop;

  drop trigger if exists guard_orders on public.orders;
  create trigger guard_orders before insert or update on public.orders
    for each row execute function public.guard_orders();
  drop trigger if exists guard_payments on public.payments;
  create trigger guard_payments before insert on public.payments
    for each row execute function public.guard_payments();
  drop trigger if exists guard_shifts on public.shifts;
  create trigger guard_shifts before insert or update on public.shifts
    for each row execute function public.guard_shifts();
end $$;

-- ---------------------------------------------------------------------
-- 1.5 جداول v2026-12-29.10 الإضافية (phase2) إن وُجدت — نفس الأسلوب:
--     select للكل (الكاشير يجلبها)، وكتابة حسب استخدام الواجهة فقط.
--     refunds والسجلات المالية إضافة فقط بلا تعديل ولا حذف.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  phase2_tables text[] := array[
    'order_channels','order_channel_links','held_orders','refunds',
    'gift_cards','gift_card_ledger','loyalty_ledger','stock_counts',
    'stock_count_items','coupon_redemptions','app_settings'];
  insert_tables text[] := array[
    'order_channels','order_channel_links','held_orders','refunds',
    'gift_cards','gift_card_ledger','loyalty_ledger','stock_counts',
    'stock_count_items','coupon_redemptions','app_settings'];
  update_tables text[] := array[
    'order_channels','order_channel_links','gift_cards','app_settings'];
  delete_tables text[] := array[
    'order_channels','order_channel_links','held_orders'];
  r record;
begin
  foreach t in array phase2_tables loop
    if to_regclass('public.' || t) is null then
      continue;  -- phase2 لم يُنفذ بعد؛ أعد تشغيل هذا الملف بعده
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists demo_all_access on public.%I', t);
    execute format('drop policy if exists rls_select on public.%I', t);
    execute format('drop policy if exists rls_insert on public.%I', t);
    execute format('drop policy if exists rls_update on public.%I', t);
    execute format('drop policy if exists rls_delete on public.%I', t);
    execute format(
      'revoke all on table public.%I from public, anon, authenticated', t);
    execute format(
      'grant select on table public.%I to anon, authenticated', t);
    execute format(
      'create policy rls_select on public.%I '
      'for select to anon, authenticated using (true)', t);
    if t = any (insert_tables) then
      execute format(
        'grant insert on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_insert on public.%I '
        'for insert to anon, authenticated with check (true)', t);
      execute format('drop trigger if exists guard_cap_insert on public.%I', t);
      execute format(
        'create trigger guard_cap_insert before insert on public.%I '
        'for each row execute function public.guard_row_cap(''100'')', t);
      execute format('drop trigger if exists guard_write on public.%I', t);
      if t = any (update_tables) then
        execute format(
          'create trigger guard_write before insert or update on public.%I '
          'for each row execute function public.guard_write()', t);
      else
        execute format(
          'create trigger guard_write before insert on public.%I '
          'for each row execute function public.guard_write()', t);
      end if;
    end if;
    if t = any (update_tables) then
      execute format(
        'grant update on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_update on public.%I '
        'for update to anon, authenticated using (true) with check (true)', t);
      execute format('drop trigger if exists guard_cap_update on public.%I', t);
      execute format(
        'create trigger guard_cap_update before update on public.%I '
        'for each row execute function public.guard_row_cap(''5'')', t);
    end if;
    if t = any (delete_tables) then
      execute format(
        'grant delete on table public.%I to anon, authenticated', t);
      execute format(
        'create policy rls_delete on public.%I '
        'for delete to anon, authenticated using (true)', t);
      execute format('drop trigger if exists guard_cap_delete on public.%I', t);
      execute format(
        'create trigger guard_cap_delete before delete on public.%I '
        'for each row execute function public.guard_row_cap(''5'')', t);
    end if;
  end loop;

  for r in
    select * from (values
      ('order_channels','tenant_id'),
      ('order_channel_links','order_id'),
      ('gift_cards','tenant_id,code,initial_balance'),
      ('app_settings','tenant_id,key')
    ) as v(tbl, cols)
  loop
    if to_regclass('public.' || r.tbl) is null then
      continue;
    end if;
    execute format('drop trigger if exists guard_immutable on public.%I',
                   r.tbl);
    execute format(
      'create trigger guard_immutable before update on public.%I '
      'for each row execute function public.guard_immutable(%s)',
      r.tbl,
      (select string_agg(quote_literal(c), ',')
       from unnest(string_to_array(r.cols, ',')) as c));
  end loop;
end $$;

commit;


-- =====================================================================
-- القسم 2: دوال RPC جاهزة للمرحلة التالية (لا تستخدمها الواجهة الحالية)
-- إنشاؤها الآن لا يغيّر سلوك السيستم، لكنه يجهّز الطريق لتضييق القراءة
-- والكتابة العامة فور تعديل الواجهة (انظر آخر الملف). كلها
-- security definer بصلاحيات المالك وبمسار بحث ثابت، ولا ترجع أي
-- بيانات حساسة (لا كلمات سر، لا بيانات عملاء آخرين).
-- =====================================================================
begin;

-- تسجيل دخول من السيرفر: يتحقق من كود المطعم والمستخدم وكلمة السر
-- ويرجع بيانات المستخدم دون كلمة السر أو PIN.
-- ملحوظة: كلمات السر ما زالت نصًا صريحًا في app_users.password_demo؛
-- التجزئة (hashing) خطوة لاحقة مع Auth — انظر آخر الملف.
create or replace function public.app_login(
  p_tenant_code text,
  p_username text,
  p_password text
)
returns table (
  user_id uuid,
  tenant_id uuid,
  tenant_code text,
  tenant_name text,
  branch_id uuid,
  username text,
  full_name text,
  role text
)
language sql
security definer
set search_path = public
as $$
  select u.id, t.id, t.code, t.name, u.branch_id,
         u.username, u.full_name, u.role
  from public.app_users u
  join public.tenants t on t.id = u.tenant_id
  where lower(trim(t.code)) = lower(trim(p_tenant_code))
    and t.is_active
    and lower(trim(u.username)) = lower(trim(p_username))
    and u.password_demo = p_password
    and u.is_active;
$$;

-- المنيو العام لمطعم واحد بكوده: كل ما تحتاجه صفحة طلب العميل فقط
-- (مطعم/فرع/تصنيفات/أصناف متاحة/أحجام/إضافات/مناطق/إعدادات متجر)،
-- دون أي جدول تشغيلي أو مالي.
create or replace function public.public_menu(p_tenant_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants%rowtype;
  v_branch public.branches%rowtype;
begin
  select * into v_tenant from public.tenants
  where lower(trim(code)) = lower(trim(p_tenant_code)) and is_active;
  if not found then
    return null;
  end if;
  select * into v_branch from public.branches
  where tenant_id = v_tenant.id and is_active
  order by created_at limit 1;

  return jsonb_build_object(
    'tenant', jsonb_build_object(
      'id', v_tenant.id, 'code', v_tenant.code, 'name', v_tenant.name),
    'branch', case when v_branch.id is null then null else
      jsonb_build_object(
        'id', v_branch.id, 'name', v_branch.name,
        'address', v_branch.address, 'phone', v_branch.phone,
        'whatsapp', v_branch.whatsapp) end,
    'categories', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.sort_order)
      from (select id, name, sort_order, image_url
            from public.categories
            where tenant_id = v_tenant.id and is_active) c), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.sort_order)
      from (select id, category_id, name, description, price, image_url,
                   station, is_available, sort_order, prep_minutes,
                   is_featured
            from public.menu_items
            where tenant_id = v_tenant.id) i), '[]'::jsonb),
    'variants', coalesce((
      select jsonb_agg(to_jsonb(v) order by v.sort_order)
      from (select iv.id, iv.item_id, iv.name, iv.price, iv.sort_order,
                   iv.is_available
            from public.item_variants iv
            join public.menu_items mi on mi.id = iv.item_id
            where mi.tenant_id = v_tenant.id) v), '[]'::jsonb),
    'modifier_groups', coalesce((
      select jsonb_agg(to_jsonb(g) order by g.sort_order)
      from (select id, name, min_select, max_select, is_required, sort_order
            from public.modifier_groups
            where tenant_id = v_tenant.id) g), '[]'::jsonb),
    'modifiers', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.sort_order)
      from (select md.id, md.group_id, md.name, md.price, md.is_available,
                   md.sort_order
            from public.modifiers md
            join public.modifier_groups mg on mg.id = md.group_id
            where mg.tenant_id = v_tenant.id) m), '[]'::jsonb),
    'item_modifier_groups', coalesce((
      select jsonb_agg(to_jsonb(x))
      from (select img.item_id, img.group_id, img.sort_order
            from public.item_modifier_groups img
            join public.menu_items mi on mi.id = img.item_id
            where mi.tenant_id = v_tenant.id) x), '[]'::jsonb),
    'delivery_zones', coalesce((
      select jsonb_agg(to_jsonb(z) order by z.sort_order)
      from (select id, name, fee, min_order, eta_minutes, is_active,
                   sort_order
            from public.delivery_zones
            where branch_id = v_branch.id and is_active) z), '[]'::jsonb),
    'settings', (
      select jsonb_build_object(
        'tax_rate', s.tax_rate,
        'service_rate', s.service_rate,
        'online_enabled', s.online_enabled,
        'whatsapp', s.whatsapp,
        'instapay', s.instapay,
        'wallet_number', s.wallet_number,
        'restaurant_name', s.restaurant_name,
        'logo_url', s.logo_url)
      from public.settings s
      where s.tenant_id = v_tenant.id
      order by (s.branch_id = v_branch.id) desc nulls last
      limit 1)
  );
end;
$$;

-- إنشاء طلب أونلاين من السيرفر: الأسعار تُحسب من المنيو نفسه لا من
-- المتصفح (لا طلب بإجمالي مزوّر)، مع فحص تفعيل الأونلاين والحد الأدنى
-- لمنطقة التوصيل. صيغة p_items:
--   [{"item_id":"...","variant_id":"..."|null,"qty":1,"notes":"",
--     "modifier_ids":["...", ...]}, ...]
create or replace function public.place_online_order(
  p_tenant_code text,
  p_customer_name text,
  p_customer_phone text,
  p_address text,
  p_landmark text,
  p_notes text,
  p_zone_id uuid,
  p_pay_method text,
  p_items jsonb
)
returns table (order_id uuid, order_number int, total numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants%rowtype;
  v_branch public.branches%rowtype;
  v_settings public.settings%rowtype;
  v_zone public.delivery_zones%rowtype;
  v_order_id uuid := gen_random_uuid();
  v_subtotal numeric := 0;
  v_tax numeric;
  v_fee numeric := 0;
  v_total numeric;
  v_line jsonb;
  v_item public.menu_items%rowtype;
  v_variant public.item_variants%rowtype;
  v_qty numeric;
  v_unit numeric;
  v_mods_total numeric;
  v_line_id uuid;
  v_mod_id uuid;
  v_mod public.modifiers%rowtype;
begin
  select * into v_tenant from public.tenants
  where lower(trim(code)) = lower(trim(p_tenant_code)) and is_active;
  if not found then
    raise exception 'مطعم غير موجود أو غير مفعّل' using errcode = '42501';
  end if;
  select * into v_branch from public.branches
  where tenant_id = v_tenant.id and is_active
  order by created_at limit 1;
  if not found then
    raise exception 'لا يوجد فرع مفعّل لهذا المطعم' using errcode = '42501';
  end if;
  select * into v_settings from public.settings
  where tenant_id = v_tenant.id
  order by (branch_id = v_branch.id) desc nulls last
  limit 1;
  if found and not v_settings.online_enabled then
    raise exception 'الطلبات الأونلاين موقوفة حاليًا' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_customer_name,''))) = 0
     or coalesce(p_customer_phone,'') !~ '^01[0-9]{9}$'
     or length(trim(coalesce(p_address,''))) = 0 then
    raise exception 'بيانات العميل أو العنوان غير مكتملة'
      using errcode = '42501';
  end if;
  if p_zone_id is not null then
    select * into v_zone from public.delivery_zones
    where id = p_zone_id and branch_id = v_branch.id and is_active;
    if not found then
      raise exception 'منطقة توصيل غير صالحة لهذا المطعم'
        using errcode = '42501';
    end if;
    v_fee := v_zone.fee;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 100 then
    raise exception 'بنود الطلب غير صالحة' using errcode = '42501';
  end if;

  -- حساب الفرعي من أسعار السيرفر أولًا قبل أي إدخال
  for v_line in select * from jsonb_array_elements(p_items) loop
    select * into v_item from public.menu_items
    where id = (v_line ->> 'item_id')::uuid
      and tenant_id = v_tenant.id and is_available;
    if not found then
      raise exception 'صنف غير متاح في منيو هذا المطعم'
        using errcode = '42501';
    end if;
    v_qty := coalesce((v_line ->> 'qty')::numeric, 1);
    if v_qty <= 0 or v_qty > 100 then
      raise exception 'كمية غير صالحة' using errcode = '42501';
    end if;
    v_unit := v_item.price;
    if nullif(v_line ->> 'variant_id','') is not null then
      select * into v_variant from public.item_variants
      where id = (v_line ->> 'variant_id')::uuid
        and item_id = v_item.id and is_available;
      if not found then
        raise exception 'حجم غير صالح لهذا الصنف' using errcode = '42501';
      end if;
      v_unit := v_variant.price;
    end if;
    select coalesce(sum(md.price), 0) into v_mods_total
    from jsonb_array_elements_text(
           coalesce(v_line -> 'modifier_ids', '[]'::jsonb)) as mid
    join public.modifiers md on md.id = mid::uuid and md.is_available
    join public.modifier_groups mg
      on mg.id = md.group_id and mg.tenant_id = v_tenant.id;
    v_subtotal := v_subtotal + round(v_qty * (v_unit + v_mods_total), 2);
  end loop;

  if v_zone.id is not null and v_subtotal < v_zone.min_order then
    raise exception 'المجموع أقل من الحد الأدنى للتوصيل في هذه المنطقة'
      using errcode = '42501';
  end if;
  v_tax := round(v_subtotal * coalesce(v_settings.tax_rate, 14) / 100, 2);
  v_total := round(v_subtotal + v_tax + v_fee, 2);

  insert into public.orders (
    id, tenant_id, branch_id, channel, order_type, status,
    customer_name, customer_phone, zone_id,
    subtotal, discount, service_charge, tax, delivery_fee, total, paid,
    notes)
  values (
    v_order_id, v_tenant.id, v_branch.id, 'online', 'delivery', 'new',
    trim(p_customer_name), p_customer_phone, p_zone_id,
    v_subtotal, 0, 0, v_tax, v_fee, v_total, 0,
    'العنوان: ' || trim(p_address)
      || case when length(trim(coalesce(p_landmark,''))) > 0
              then ' — ' || trim(p_landmark) else '' end
      || case when length(trim(coalesce(p_notes,''))) > 0
              then ' | ' || trim(p_notes) else '' end
      || ' | الدفع: ' || case coalesce(p_pay_method,'cash')
                            when 'instapay' then 'انستاباي'
                            when 'wallet' then 'محفظة'
                            else 'عند الاستلام' end);

  for v_line in select * from jsonb_array_elements(p_items) loop
    select * into v_item from public.menu_items
    where id = (v_line ->> 'item_id')::uuid;
    v_qty := coalesce((v_line ->> 'qty')::numeric, 1);
    v_unit := v_item.price;
    v_variant := null;
    if nullif(v_line ->> 'variant_id','') is not null then
      select * into v_variant from public.item_variants
      where id = (v_line ->> 'variant_id')::uuid;
      v_unit := v_variant.price;
    end if;
    select coalesce(sum(md.price), 0) into v_mods_total
    from jsonb_array_elements_text(
           coalesce(v_line -> 'modifier_ids', '[]'::jsonb)) as mid
    join public.modifiers md on md.id = mid::uuid
    join public.modifier_groups mg
      on mg.id = md.group_id and mg.tenant_id = v_tenant.id;
    v_line_id := gen_random_uuid();
    insert into public.order_items (
      id, order_id, item_id, item_name, variant_name, variant_id,
      qty, unit_price, line_total, station, status, notes)
    values (
      v_line_id, v_order_id, v_item.id, v_item.name,
      coalesce(v_variant.name, ''), v_variant.id,
      v_qty, v_unit + v_mods_total,
      round(v_qty * (v_unit + v_mods_total), 2),
      coalesce(v_item.station, 'grill'), 'pending',
      coalesce(v_line ->> 'notes', ''));
    for v_mod_id in
      select mid::uuid
      from jsonb_array_elements_text(
             coalesce(v_line -> 'modifier_ids', '[]'::jsonb)) as mid
    loop
      select md.* into v_mod
      from public.modifiers md
      join public.modifier_groups mg
        on mg.id = md.group_id and mg.tenant_id = v_tenant.id
      where md.id = v_mod_id;
      if found then
        insert into public.order_item_modifiers (
          order_item_id, name, price, qty, modifier_id)
        values (v_line_id, v_mod.name, v_mod.price, 1, v_mod.id);
      end if;
    end loop;
  end loop;

  return query
    select o.id, o.order_number, o.total
    from public.orders o where o.id = v_order_id;
end;
$$;

-- تتبع طلب العميل برقم الطلب + رقم موبايله (لا يكفي رقم الطلب وحده،
-- ويرجع الحالة والإجمالي فقط دون أي بيانات أخرى).
create or replace function public.track_online_order(
  p_tenant_code text,
  p_order_number int,
  p_customer_phone text
)
returns table (
  order_number int,
  status text,
  total numeric,
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select o.order_number, o.status, o.total, o.created_at
  from public.orders o
  join public.tenants t on t.id = o.tenant_id
  where lower(trim(t.code)) = lower(trim(p_tenant_code))
    and o.order_number = p_order_number
    and o.customer_phone = p_customer_phone;
$$;

revoke execute on function public.app_login(text, text, text)
  from public;
revoke execute on function public.public_menu(text) from public;
revoke execute on function public.place_online_order(
  text, text, text, text, text, text, uuid, text, jsonb) from public;
revoke execute on function public.track_online_order(text, int, text)
  from public;
grant execute on function public.app_login(text, text, text)
  to anon, authenticated;
grant execute on function public.public_menu(text)
  to anon, authenticated;
grant execute on function public.place_online_order(
  text, text, text, text, text, text, uuid, text, jsonb)
  to anon, authenticated;
grant execute on function public.track_online_order(text, int, text)
  to anon, authenticated;

commit;


-- =====================================================================
-- القسم 3: التحقق بعد التشغيل (استعلامات قراءة فقط — تُنفذ مع الملف)
-- =====================================================================

-- 3.1 مصفوفة السياسات الفعلية: يجب ألا يظهر demo_all_access إطلاقًا،
--     وكل جدول له rls_select، والباقي حسب المصفوفة في 1.2.
select tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
order by tablename, cmd;

-- 3.2 صلاحيات anon الفعلية على الجداول الـ36.
select table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'anon'
order by table_name, privilege_type;

-- 3.3 الحرّاس المركبة.
select event_object_table as table_name, trigger_name,
       event_manipulation, action_timing
from information_schema.triggers
where trigger_schema = 'public' and trigger_name like 'guard_%'
order by event_object_table, trigger_name, event_manipulation;

-- 3.4 فحوص اتساق البيانات الحالية (كلها يجب أن ترجع صفرًا؛ إن وُجدت
--     صفوف مخالفة فهي بيانات قديمة تحتاج إصلاحًا يدويًا من المالك،
--     والحرّاس لن يمنعوا تغيير حالة تلك الطلبات لكن سيمنعون تعديل
--     مبالغها حتى تُصلح).
select 'orders_total_mismatch' as check_name, count(*) as bad_rows
from public.orders
where abs(total - (subtotal - discount + service_charge + tax
                   + delivery_fee)) > 0.02
union all
select 'orders_paid_gt_total', count(*)
from public.orders where paid > total + 0.01
union all
select 'orders_discount_gt_subtotal', count(*)
from public.orders where discount > subtotal + 0.01
union all
select 'branches_multi_open_shifts', count(*)
from (select branch_id from public.shifts
      where status = 'open' group by branch_id having count(*) > 1) x
union all
select 'tenants_without_active_admin', count(*)
from public.tenants t
where not exists (
  select 1 from public.app_users u
  where u.tenant_id = t.id and u.role = 'admin' and u.is_active);

-- ---------------------------------------------------------------------
-- 3.5 اختبارات يدوية بدور anon (اختيارية — شغّل كل اختبار في معاملة
--     منفصلة، والمتوقع مكتوب بجانبه؛ لا تشغّلها كلها دفعة واحدة لأن
--     أول خطأ متوقع سيوقف الباقي):
--
--   begin; set local role anon;
--   delete from public.orders;            -- متوقع: خطأ صلاحية/سياسة
--   rollback;
--
--   begin; set local role anon;
--   update public.payments set amount = 0; -- متوقع: خطأ صلاحية/سياسة
--   rollback;
--
--   begin; set local role anon;
--   insert into public.tenants (code, name) values ('x','x');
--                                          -- متوقع: خطأ صلاحية/سياسة
--   rollback;
--
--   begin; set local role anon;
--   update public.menu_items set price = price;  -- متوقع: ينجح إن كان
--   rollback;                                    -- عدد الأصناف <= 5
--
--   select * from public.app_login('demo','admin','1234');
--                                          -- متوقع: صف المدير دون كلمة سر
--   select public.public_menu('demo') -> 'tenant';
--                                          -- متوقع: بيانات المطعم التجريبي
--
-- وبعدها تجربة الواجهة كاملة: دخول الكاشير، طلب صالة وتيك أواي
-- ودليفري، دفع مقسم، فتح/إغلاق وردية، تعديل صنف وسعر، طلب من صفحة
-- العميل order/ وتتبعه، والتأكد أن أيقونة الاتصال خضراء (live)
-- لا وضع تجريبي.
-- ---------------------------------------------------------------------


-- =====================================================================
-- القسم 4: التراجع (rollback) — لا يُنفذ إلا عند الحاجة، بإزالة
-- التعليق عن الكتلة التالية. يعيد demo_all_access كما كان تمامًا
-- ويحذف الحرّاس والدوال. تحذير: التراجع يعيد فتح كل شيء بما فيه
-- الحذف الجماعي — للطوارئ فقط أثناء التجربة، لا قبل عميل حقيقي.
-- =====================================================================
-- begin;
-- do $$
-- declare t text;
-- begin
--   foreach t in array array[
--     'tenants','branches','app_users','categories','menu_items',
--     'item_variants','modifier_groups','modifiers','item_modifier_groups',
--     'dining_areas','dining_tables','customers','customer_addresses',
--     'orders','order_items','order_item_modifiers','payments',
--     'kitchen_stations','ingredients','recipes','recipe_lines',
--     'stock_movements','suppliers','purchase_orders','purchase_order_items',
--     'drivers','delivery_zones','deliveries','reservations',
--     'waitlist_entries','shifts','cash_movements','coupons','expenses',
--     'settings','audit_logs',
--     'order_channels','order_channel_links','held_orders','refunds',
--     'gift_cards','gift_card_ledger','loyalty_ledger','stock_counts',
--     'stock_count_items','coupon_redemptions','app_settings'] loop
--     if to_regclass('public.' || t) is null then continue; end if;
--     execute format('drop policy if exists rls_select on public.%I', t);
--     execute format('drop policy if exists rls_insert on public.%I', t);
--     execute format('drop policy if exists rls_update on public.%I', t);
--     execute format('drop policy if exists rls_delete on public.%I', t);
--     execute format('drop policy if exists demo_all_access on public.%I', t);
--     execute format(
--       'grant select, insert, update, delete on table public.%I '
--       'to anon, authenticated', t);
--     execute format(
--       'create policy demo_all_access on public.%I '
--       'for all to anon, authenticated using (true) with check (true)', t);
--     execute format('drop trigger if exists guard_cap_insert on public.%I', t);
--     execute format('drop trigger if exists guard_cap_update on public.%I', t);
--     execute format('drop trigger if exists guard_cap_delete on public.%I', t);
--     execute format('drop trigger if exists guard_immutable on public.%I', t);
--     execute format('drop trigger if exists guard_write on public.%I', t);
--     execute format('drop trigger if exists guard_delete on public.%I', t);
--   end loop;
-- end $$;
-- drop trigger if exists guard_orders on public.orders;
-- drop trigger if exists guard_payments on public.payments;
-- drop trigger if exists guard_shifts on public.shifts;
-- drop function if exists public.guard_row_cap();
-- drop function if exists public.guard_immutable();
-- drop function if exists public.guard_write();
-- drop function if exists public.guard_orders();
-- drop function if exists public.guard_payments();
-- drop function if exists public.guard_shifts();
-- drop function if exists public.guard_delete();
-- drop function if exists public.app_login(text, text, text);
-- drop function if exists public.public_menu(text);
-- drop function if exists public.place_online_order(
--   text, text, text, text, text, text, uuid, text, jsonb);
-- drop function if exists public.track_online_order(text, int, text);
-- commit;
-- (قيد deliveries_status_check الموسّع يبقى — لا ضرر منه، والواجهة
--  تحتاجه لحالة picked_up.)


-- =====================================================================
-- القسم 5: المرحلة التالية — عزل حقيقي بين المطاعم (يحتاج Auth)
-- لا يُنفذ شيء هنا الآن؛ هذه خطة التنفيذ الدقيقة عند قرار المالك،
-- وتعديلات الواجهة المطلوبة تُنسّق مع إصدار الواجهة التالي ولا
-- تُنشر منفردة:
--
-- أ) Supabase Auth لكل مستخدم مطعم (بريد/كلمة سر أو رقم موبايل)،
--    وربط auth.users.id بصف app_users (عمود auth_user_id)، ووضع
--    tenant_id/branch_id/role في app_metadata (claims) عبر
--    service_role أو Auth Hook — لا من المتصفح أبدًا.
-- ب) سياسات authenticated مقيدة بالمطعم لكل جدول تشغيلي، مثال:
--      using (tenant_id = (auth.jwt() -> 'app_metadata'
--                          ->> 'tenant_id')::uuid)
--    وللجداول الفرعية عبر join للجدول الأب (order_items عبر orders،
--    item_variants عبر menu_items...). وقيود دور إضافية عند الحاجة
--    (المطبخ لا يعدّل أسعارًا، الكاشير لا يدير مستخدمين) من claim الدور.
-- ج) anon بعدها لا يقرأ أي جدول مباشرة: صفحة العميل تستخدم
--    public_menu(?s=كود-المطعم) و place_online_order و
--    track_online_order فقط، وتُسحب صلاحيات anon من كل الجداول.
-- د) تعديلات واجهة لازمة وقتها (تنسيق مع مسار الإصدار):
--    1. الدخول عبر Supabase Auth (أو app_login كخطوة انتقالية) بدل
--       جلب app_users ومقارنة password_demo في المتصفح، وإخفاء
--       كلمة السر/PIN من شاشة المستخدمين.
--    2. loadData يجلب بيانات مطعم المستخدم فقط بفلتر tenant/branch
--       (أو يعتمد على RLS) بدل select=* لكل المطاعم، ومعالجة فشل
--       جدول واحد دون إسقاط السيستم كله للوضع التجريبي.
--    3. صفحة order/ تأخذ كود المطعم من الرابط (?s=code) وتستخدم
--       دوال RPC الثلاث بدل قراءة الجداول وإدخال الطلب مباشرة
--       (حاليًا تأخذ أول مطعم/فرع limit 1 — أي أنها عمليًا لمطعم
--       واحد فقط، والطلبات الأونلاين متعددة المطاعم غير مدعومة بعد).
--    4. تجزئة كلمات السر (pgcrypto crypt) أو الاستغناء عنها بـ Auth،
--       وتغيير كلمات السر التجريبية 1234 قبل أي عميل.
-- هـ) بعد Auth تصبح الحرّاس الحالية طبقة دفاع ثانية (تبقى كما هي)،
--    ويُضاف تقييد أعمدة حساسة بصلاحيات أعمدة عند الحاجة.
-- =====================================================================
