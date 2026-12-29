-- =====================================================================
-- كاشير المطاعم — منصة «جاهز» | auth-lockdown.sql
-- عزل حقيقي بين المطاعم بـ Supabase Auth + tenant_members.
--
-- ⛔⛔ ما يتنفذش الملف ده إلا بعد إنشاء Auth users وربطهم في
-- tenant_members وتجهيز الواجهة — تنفيذه قبل كده هيقفل السيستم على
-- الكل (anon هيتسحب من كل الجداول في القسم ب). ⛔⛔
--
-- خطوات التنفيذ بالترتيب (محمد):
--   0) شروط قبل أي حاجة:
--      - migration-2026-12-29-phase3.sql متنفذ (جدول tenant_members).
--      - rls-hardening.sql متنفذ (دوال RPC العامة لصفحة العميل).
--      - الواجهة معدّلة: دخول الموظفين بـ Supabase Auth
--        (signInWithPassword) وطلبات REST تحمل JWT المستخدم، مش
--        مفتاح anon وحده. وصفحة طلب العميل (order/) شغالة بدوال
--        public_menu / place_online_order / track_online_order فقط،
--        مش بقراءة الجداول مباشرة. من غير التعديلين دول القفل
--        هيوقف الكاشير وصفحة العميل.
--   1) إنشاء مستخدم Auth لكل مطعم (الأفضل: لكل موظف حسابه):
--      Supabase Dashboard ← مشروع "Restaurant pos" ← Authentication
--      ← Users ← Add user ← Create new user: بريد وكلمة سر قوية،
--      وفعّل Auto Confirm User. انسخ UUID المستخدم من قائمة Users.
--      كلمة السر دي بتاعة صاحب المطعم/الموظف — ما تتبعتش في شات.
--   2) ربط المستخدم بالمطعم في tenant_members (SQL Editor)، مثال
--      لمطعم demo — استبدل <AUTH_USER_UUID> والبريد بالقيم الحقيقية:
--        insert into public.tenant_members
--          (tenant_id, branch_id, app_user_id, auth_user_id, email,
--           role, is_active)
--        select t.id, b.id, u.id, '<AUTH_USER_UUID>'::uuid,
--               'owner@example.com', 'admin', true
--          from public.tenants t
--          join public.branches b on b.tenant_id = t.id
--          left join public.app_users u
--            on u.tenant_id = t.id and u.role = 'admin'
--         where t.code = 'demo'
--         order by b.created_at
--         limit 1
--        on conflict (auth_user_id, tenant_id)
--        do update set is_active = true, role = excluded.role;
--      (صف الزرع التجريبي غير المفعّل في phase3 placeholder — احذفه
--      أو حدّثه بالمعرف الحقيقي، ما تفعّلوش كما هو.)
--      كرر الخطوتين 1 و2 لكل مطعم/موظف قبل القفل، وإلا المطعم اللي
--      مالوش عضو نشط هيتقفل عليه السيستم.
--   3) تجربة قبل القفل: شغّل القسم أ بس من الملف ده (من أوله لحد
--      علامة «القسم ب») — ده بينشئ الدوال وسياسات authenticated
--      المقيدة بالمطعم من غير ما يسحب anon، فالسيستم الحالي يفضل
--      شغال. بعدين جرّب: دخول الواجهة بحساب Auth وطلب كاشير ودفع
--      ووردية، وتأكد إن بيانات مطعم تاني مش ظاهرة. تجربة SQL سريعة
--      (في معاملة تتلغي، استبدل UUID):
--        begin;
--        set local role authenticated;
--        set local request.jwt.claims =
--          '{"sub":"<AUTH_USER_UUID>","role":"authenticated"}';
--        select public.is_tenant_member(
--          (select id from public.tenants where code = 'demo'));
--        select count(*) from public.orders;
--        rollback;
--   4) القفل: بعد نجاح التجربة شغّل القسم ب (أو الملف كله من الأول —
--      idempotent) لسحب anon من كل الجداول وحذف سياسات rls_*/
--      demo_all_access. بعدها تجربة كاملة تاني: كاشير + طلب أونلاين
--      من صفحة العميل + تتبع طلب.
--   5) تراجع عند الحاجة: إعادة تشغيل rls-hardening.sql ثم
--      migration-2026-12-29-phase3.sql بترجع سياسات anon الحالية
--      (سياسات auth_tenant_* بتفضل موجودة بلا ضرر، أو احذفها يدويًا).
--
-- الدوال: current_tenant_ids() و is_tenant_member(tenant_id)
-- بـ security definer حتى تقرأ tenant_members من غير ما تدخل في
-- حلقة RLS على نفس الجدول، ومسار بحث ثابت. العضوية النشطة فقط
-- (is_active) هي اللي بتفتح البيانات؛ تعطيل عضو يقفله فورًا.
-- =====================================================================

begin;

-- شرط أساسي: جدول الربط من phase3 لازم يكون موجودًا
do $$
begin
  if to_regclass('public.tenant_members') is null then
    raise exception 'شغّل migration-2026-12-29-phase3.sql الأول — جدول tenant_members مش موجود';
  end if;
end $$;

-- مطاعم المستخدم الحالي (من ربط tenant_members النشط فقط)
create or replace function public.current_tenant_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select tm.tenant_id
    from public.tenant_members tm
   where tm.auth_user_id = auth.uid()
     and tm.is_active;
$$;

create or replace function public.is_tenant_member(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.tenant_members tm
     where tm.auth_user_id = auth.uid()
       and tm.tenant_id = p_tenant_id
       and tm.is_active);
$$;

revoke execute on function public.current_tenant_ids()
  from public, anon;
revoke execute on function public.is_tenant_member(uuid)
  from public, anon;
grant execute on function public.current_tenant_ids() to authenticated;
grant execute on function public.is_tenant_member(uuid) to authenticated;

-- =====================================================================
-- القسم أ: سياسات authenticated مقيدة بالمطعم على جداول السيستم الـ62
-- (مباشرة بـ tenant_id، أو عبر branch، أو عبر الجدول الأب مثل
-- order_items عبر orders). تشغيل هذا القسم وحده لا يقفل anon —
-- للتجربة الآمنة قبل القفل الكامل في القسم ب.
-- مصفوفة العمليات: insert للكل عدا tenants (إنشاء مطعم من لوحة
-- المنصة/SQL فقط)، و update/delete مقيدان كما في rls-hardening مع
-- فتح إدارة الفروع/المحطات/الوصفات للعضو المسجل. السجلات المالية
-- والتدقيق (payments/refunds/cash_movements/audit_logs/table_transfers
-- وغيرها) إضافة فقط بلا تعديل ولا حذف من المتصفح.
-- ملحوظة: أي عضو نشط في المطعم يقدر ينفذ عمليات المصفوفة داخل
-- مطعمه؛ تقييد الأدوار (مدير فقط لإدارة الأعضاء/التكاملات مثلًا)
-- خطوة لاحقة بشرط إضافي على tenant_members.role عند الحاجة.
-- =====================================================================
do $$
declare
  r record;
  insert_tables text[] := array[
    'branches', 'app_users', 'categories', 'menu_items', 'item_variants',
    'modifier_groups', 'modifiers', 'item_modifier_groups', 'dining_areas',
    'dining_tables', 'kitchen_stations', 'delivery_zones', 'drivers',
    'customers', 'customer_addresses', 'ingredients', 'recipes',
    'recipe_lines', 'suppliers', 'purchase_orders', 'purchase_order_items',
    'shifts', 'orders', 'order_items', 'order_item_modifiers', 'payments',
    'deliveries', 'reservations', 'waitlist_entries', 'cash_movements',
    'coupons', 'expenses', 'stock_movements', 'settings', 'audit_logs',
    'order_channels', 'order_channel_links', 'held_orders', 'refunds',
    'gift_cards', 'gift_card_ledger', 'loyalty_ledger', 'stock_counts',
    'stock_count_items', 'coupon_redemptions', 'app_settings', 'offers',
    'offer_items', 'combos', 'combo_items', 'bill_splits',
    'table_transfers', 'customer_reviews', 'whatsapp_campaigns',
    'campaign_recipients', 'integration_settings', 'branch_item_prices',
    'ingredient_batches', 'print_jobs', 'tenant_members',
    'customer_favorites'];
  update_tables text[] := array[
    'tenants', 'branches', 'app_users', 'categories', 'menu_items',
    'item_variants', 'modifier_groups', 'modifiers', 'dining_areas',
    'dining_tables', 'kitchen_stations', 'delivery_zones', 'drivers',
    'customers', 'customer_addresses', 'ingredients', 'recipes',
    'recipe_lines', 'suppliers', 'purchase_orders', 'purchase_order_items',
    'orders', 'order_items', 'order_item_modifiers', 'deliveries',
    'reservations', 'waitlist_entries', 'shifts', 'coupons', 'expenses',
    'settings', 'order_channels', 'order_channel_links', 'held_orders',
    'gift_cards', 'stock_counts', 'app_settings', 'offers', 'offer_items',
    'combos', 'combo_items', 'bill_splits', 'customer_reviews',
    'whatsapp_campaigns', 'campaign_recipients', 'integration_settings',
    'branch_item_prices', 'ingredient_batches', 'print_jobs',
    'tenant_members'];
  delete_tables text[] := array[
    'app_users', 'categories', 'menu_items', 'item_variants',
    'modifier_groups', 'modifiers', 'item_modifier_groups', 'dining_areas',
    'dining_tables', 'kitchen_stations', 'customers', 'customer_addresses',
    'ingredients', 'recipes', 'recipe_lines', 'suppliers', 'coupons',
    'expenses', 'order_channels', 'order_channel_links', 'held_orders',
    'app_settings', 'offers', 'offer_items', 'combos', 'combo_items',
    'bill_splits', 'customer_reviews', 'whatsapp_campaigns',
    'campaign_recipients', 'branch_item_prices', 'ingredient_batches',
    'print_jobs', 'tenant_members', 'customer_favorites'];
begin
  for r in
    select * from (values
      ('tenants', 'id in (select public.current_tenant_ids())'),
      ('branches', 'tenant_id in (select public.current_tenant_ids())'),
      ('app_users', 'tenant_id in (select public.current_tenant_ids())'),
      ('categories', 'tenant_id in (select public.current_tenant_ids())'),
      ('menu_items', 'tenant_id in (select public.current_tenant_ids())'),
      ('item_variants', 'exists (select 1 from public.menu_items p where p.id = item_variants.item_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('modifier_groups', 'tenant_id in (select public.current_tenant_ids())'),
      ('modifiers', 'exists (select 1 from public.modifier_groups p where p.id = modifiers.group_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('item_modifier_groups', 'exists (select 1 from public.menu_items p where p.id = item_modifier_groups.item_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('dining_areas', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('dining_tables', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('kitchen_stations', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('delivery_zones', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('drivers', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('customers', 'tenant_id in (select public.current_tenant_ids())'),
      ('customer_addresses', 'exists (select 1 from public.customers p where p.id = customer_addresses.customer_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('ingredients', 'tenant_id in (select public.current_tenant_ids())'),
      ('recipes', 'exists (select 1 from public.menu_items p where p.id = recipes.item_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('recipe_lines', 'exists (select 1 from public.recipes r join public.menu_items p on p.id = r.item_id where r.id = recipe_lines.recipe_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('suppliers', 'tenant_id in (select public.current_tenant_ids())'),
      ('purchase_orders', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('purchase_order_items', 'exists (select 1 from public.purchase_orders po join public.branches b on b.id = po.branch_id where po.id = purchase_order_items.po_id and b.tenant_id in (select public.current_tenant_ids()))'),
      ('shifts', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('orders', 'tenant_id in (select public.current_tenant_ids())'),
      ('order_items', 'exists (select 1 from public.orders p where p.id = order_items.order_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('order_item_modifiers', 'exists (select 1 from public.order_items oi join public.orders p on p.id = oi.order_id where oi.id = order_item_modifiers.order_item_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('payments', 'exists (select 1 from public.orders p where p.id = payments.order_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('deliveries', 'exists (select 1 from public.orders p where p.id = deliveries.order_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('reservations', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('waitlist_entries', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('cash_movements', 'exists (select 1 from public.shifts s join public.branches b on b.id = s.branch_id where s.id = cash_movements.shift_id and b.tenant_id in (select public.current_tenant_ids()))'),
      ('coupons', 'tenant_id in (select public.current_tenant_ids())'),
      ('expenses', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('stock_movements', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('settings', 'tenant_id in (select public.current_tenant_ids())'),
      ('audit_logs', 'tenant_id in (select public.current_tenant_ids())'),
      ('order_channels', 'tenant_id in (select public.current_tenant_ids())'),
      ('order_channel_links', 'exists (select 1 from public.orders p where p.id = order_channel_links.order_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('held_orders', 'tenant_id in (select public.current_tenant_ids())'),
      ('refunds', 'tenant_id in (select public.current_tenant_ids())'),
      ('gift_cards', 'tenant_id in (select public.current_tenant_ids())'),
      ('gift_card_ledger', 'exists (select 1 from public.gift_cards p where p.id = gift_card_ledger.gift_card_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('loyalty_ledger', 'tenant_id in (select public.current_tenant_ids())'),
      ('stock_counts', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('stock_count_items', 'exists (select 1 from public.stock_counts sc join public.branches b on b.id = sc.branch_id where sc.id = stock_count_items.count_id and b.tenant_id in (select public.current_tenant_ids()))'),
      ('coupon_redemptions', 'tenant_id in (select public.current_tenant_ids())'),
      ('app_settings', 'tenant_id in (select public.current_tenant_ids())'),
      ('offers', 'tenant_id in (select public.current_tenant_ids())'),
      ('offer_items', 'exists (select 1 from public.offers p where p.id = offer_items.offer_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('combos', 'tenant_id in (select public.current_tenant_ids())'),
      ('combo_items', 'exists (select 1 from public.combos p where p.id = combo_items.combo_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('bill_splits', 'tenant_id in (select public.current_tenant_ids())'),
      ('table_transfers', 'tenant_id in (select public.current_tenant_ids())'),
      ('customer_reviews', 'tenant_id in (select public.current_tenant_ids())'),
      ('whatsapp_campaigns', 'tenant_id in (select public.current_tenant_ids())'),
      ('campaign_recipients', 'exists (select 1 from public.whatsapp_campaigns p where p.id = campaign_recipients.campaign_id and p.tenant_id in (select public.current_tenant_ids()))'),
      ('integration_settings', 'tenant_id in (select public.current_tenant_ids())'),
      ('branch_item_prices', 'branch_id in (select b.id from public.branches b where b.tenant_id in (select public.current_tenant_ids()))'),
      ('ingredient_batches', 'tenant_id in (select public.current_tenant_ids())'),
      ('print_jobs', 'tenant_id in (select public.current_tenant_ids())'),
      ('tenant_members', 'tenant_id in (select public.current_tenant_ids())'),
      ('customer_favorites', 'tenant_id in (select public.current_tenant_ids())')
    ) as v(tbl, tenant_expr)
  loop
    if to_regclass('public.' || r.tbl) is null then
      continue;  -- جدول من مرحلة لم تُنفذ بعد؛ أعد التشغيل بعدها
    end if;
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('drop policy if exists auth_tenant_select on public.%I', r.tbl);
    execute format('drop policy if exists auth_tenant_insert on public.%I', r.tbl);
    execute format('drop policy if exists auth_tenant_update on public.%I', r.tbl);
    execute format('drop policy if exists auth_tenant_delete on public.%I', r.tbl);
    execute format('grant select on table public.%I to authenticated', r.tbl);
    execute format(
      'create policy auth_tenant_select on public.%I '
      'for select to authenticated using (%s)', r.tbl, r.tenant_expr);
    if r.tbl = any (insert_tables) then
      execute format('grant insert on table public.%I to authenticated', r.tbl);
      execute format(
        'create policy auth_tenant_insert on public.%I '
        'for insert to authenticated with check (%s)', r.tbl, r.tenant_expr);
    end if;
    if r.tbl = any (update_tables) then
      execute format('grant update on table public.%I to authenticated', r.tbl);
      execute format(
        'create policy auth_tenant_update on public.%I '
        'for update to authenticated using (%s) with check (%s)',
        r.tbl, r.tenant_expr, r.tenant_expr);
    end if;
    if r.tbl = any (delete_tables) then
      execute format('grant delete on table public.%I to authenticated', r.tbl);
      execute format(
        'create policy auth_tenant_delete on public.%I '
        'for delete to authenticated using (%s)', r.tbl, r.tenant_expr);
    end if;
  end loop;
end $$;

-- =====================================================================
-- القسم ب: القفل الكامل — سحب anon من كل الجداول
-- ⚠️ لا تشغّل هذا القسم إلا بعد: إنشاء Auth users + ربطهم في
-- tenant_members + تجربة دخول الواجهة بـ Auth + نقل صفحة طلب العميل
-- لدوال RPC العامة. بعد هذا القسم، مفتاح anon وحده لا يقرأ ولا يكتب
-- أي جدول مباشرة؛ صفحة العميل تشتغل فقط عبر public_menu و
-- place_online_order و track_online_order (من rls-hardening).
-- =====================================================================
do $$
declare
  t text;
  all_tables text[] := array[
    'tenants','branches','app_users','categories','menu_items',
    'item_variants','modifier_groups','modifiers','item_modifier_groups','dining_areas',
    'dining_tables','kitchen_stations','delivery_zones','drivers','customers',
    'customer_addresses','ingredients','recipes','recipe_lines','suppliers',
    'purchase_orders','purchase_order_items','shifts','orders','order_items',
    'order_item_modifiers','payments','deliveries','reservations','waitlist_entries',
    'cash_movements','coupons','expenses','stock_movements','settings',
    'audit_logs','order_channels','order_channel_links','held_orders','refunds',
    'gift_cards','gift_card_ledger','loyalty_ledger','stock_counts','stock_count_items',
    'coupon_redemptions','app_settings','offers','offer_items','combos',
    'combo_items','bill_splits','table_transfers','customer_reviews','whatsapp_campaigns',
    'campaign_recipients','integration_settings','branch_item_prices','ingredient_batches','print_jobs',
    'tenant_members','customer_favorites'];
begin
  foreach t in array all_tables loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('drop policy if exists demo_all_access on public.%I', t);
    execute format('drop policy if exists rls_select on public.%I', t);
    execute format('drop policy if exists rls_insert on public.%I', t);
    execute format('drop policy if exists rls_update on public.%I', t);
    execute format('drop policy if exists rls_delete on public.%I', t);
    execute format(
      'revoke all on table public.%I from public, anon', t);
  end loop;

  -- تسلسل أرقام الطلبات: للمسجلين فقط بعد القفل
  if to_regclass('public.order_number_seq') is not null then
    revoke all on sequence public.order_number_seq from public, anon;
    grant usage on sequence public.order_number_seq to authenticated;
  end if;

  -- app_login (مقارنة كلمة سر app_users) لم يعد مدخلًا عامًا بعد Auth؛
  -- دوال صفحة العميل الثلاث تبقى anon عمدًا (منيو/طلب/تتبع فقط).
  if to_regprocedure('public.app_login(text,text,text)') is not null then
    revoke execute on function public.app_login(text, text, text)
      from public, anon;
    grant execute on function public.app_login(text, text, text)
      to authenticated;
  end if;
end $$;

commit;

-- تحقق بعد القفل: سياسات auth_tenant_* موجودة، وصلاحيات anon على
-- الجداول صفر (صفوف anon يجب أن تكون 0).
select count(*) as auth_tenant_policies
  from pg_policies
 where schemaname = 'public' and policyname like 'auth_tenant_%';
select count(*) as anon_table_grants
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee = 'anon';
