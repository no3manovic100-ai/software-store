-- 2026-12-21-90 — المتجر الأونلاين والدليفري جوه الكاشير
-- كله إضافي: جداول جديدة + عمودين على products + دوال جديدة.
-- مفيش أي تغيير في جدول أو دالة موجودة، فالكاشير القديم بيفضل شغال زي ما هو.

alter table public.products add column if not exists online_ok boolean not null default true;
alter table public.products add column if not exists image_url text;

-- 1) إعدادات المتجر الأونلاين (لكل فرع/متجر)
create table if not exists public.online_settings (
  store_id uuid primary key references public.stores(id) on delete cascade,
  enabled boolean not null default false,
  slug text unique,
  display_name text,
  logo_url text,
  cover_url text,
  phone text,
  whatsapp text,
  min_order bigint not null default 0,
  prep_minutes int not null default 30,
  open_days int[] not null default '{0,1,2,3,4,5,6}',
  open_from time,
  open_to time,
  closed_message text,
  show_qty boolean not null default false,
  delivery_note text,
  updated_at timestamptz not null default now()
);

-- 2) مناطق التوصيل
create table if not exists public.delivery_zones (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  fee bigint not null default 0,
  min_order bigint,
  eta_minutes int,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists delivery_zones_store_idx on public.delivery_zones(store_id, sort);

-- 3) طرق الدفع المتاحة للدليفري (قايمة يديرها صاحب المحل)
create table if not exists public.online_pay_methods (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  label text not null,
  kind text not null default 'cash' check (kind in ('cash','card','wallet','other')),
  pos_method text not null default 'cash',
  instructions text,
  enabled boolean not null default true,
  sort int not null default 0
);
create index if not exists online_pay_methods_store_idx on public.online_pay_methods(store_id, sort);

-- 4) الطيارين
create table if not exists public.delivery_drivers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  phone text,
  active boolean not null default true,
  sort int not null default 0
);
create index if not exists delivery_drivers_store_idx on public.delivery_drivers(store_id, sort);

-- 5) الأوردرات
create table if not exists public.online_orders (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  order_no int not null,
  track_token uuid not null default gen_random_uuid(),
  customer_name text,
  phone text not null,
  address text,
  zone_id uuid,
  zone_name text,
  notes text,
  subtotal bigint not null default 0,
  discount bigint not null default 0,
  vat bigint not null default 0,
  vat_bp int not null default 1400,
  vat_mode text not null default 'included',
  delivery_fee bigint not null default 0,
  total bigint not null default 0,
  pay_label text,
  pay_kind text,
  pos_method text default 'cash',
  status text not null default 'new' check (status in ('new','accepted','preparing','on_way','done','cancelled')),
  cancel_reason text,
  driver_id uuid,
  driver_name text,
  invoice_id uuid,
  invoice_no int,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  done_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (store_id, order_no)
);
create index if not exists online_orders_store_idx on public.online_orders(store_id, created_at desc);
create index if not exists online_orders_status_idx on public.online_orders(store_id, status);
create index if not exists online_orders_phone_idx on public.online_orders(store_id, phone, created_at desc);

create table if not exists public.online_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.online_orders(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid,
  name text not null,
  unit text not null default 'piece',
  factor int not null default 1,
  milli bigint not null,
  unit_price bigint not null,
  line_total bigint not null,
  discount bigint not null default 0
);
create index if not exists online_order_items_order_idx on public.online_order_items(order_id);

-- =====================================================================
-- دوال الصفحة العامة (بتتنادى بمفتاح anon من غير تسجيل دخول)
-- =====================================================================

-- المتجر من اللينك العام
create or replace function public.online_store_by_slug(p_slug text)
returns uuid language sql stable security definer set search_path to 'public','extensions' as $fn$
  select s.store_id
    from public.online_settings s
    join public.stores st on st.id = s.store_id
   where (lower(coalesce(s.slug,'')) = lower(trim(coalesce(p_slug,'')))
       or lower(st.code) = lower(trim(coalesce(p_slug,''))))
     and s.enabled
     and st.is_active
     -- إضافة الدليفري المدفوعة: لو المحل مربوط باشتراك جاهز لازم الميزة
     -- تكون مفعّلة فيه؛ المحل غير المسجل في جاهز يفضل مفتوح زي الكاشير.
     and (
       not exists (
         select 1 from public.customer_products cp
          where cp.system_slug = 'supermarket' and cp.tenant_ref = st.code
       )
       or exists (
         select 1 from public.customer_products cp
          where cp.system_slug = 'supermarket' and cp.tenant_ref = st.code
            and cp.status in ('active','trial')
            and cp.features->>'online_delivery' = 'true'
       )
     )
   limit 1;
$fn$;

create or replace function public.online_is_open(p_store uuid, p_at timestamptz default now())
returns boolean language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare s public.online_settings; v_now timestamp; v_dow int; v_time time;
begin
  select * into s from public.online_settings where store_id = p_store;
  if not found or not s.enabled then return false; end if;
  if s.open_from is null or s.open_to is null then return true; end if;
  v_now := p_at at time zone 'Africa/Cairo';
  v_dow := extract(dow from v_now)::int;
  v_time := v_now::time;
  if not (v_dow = any(s.open_days)) then return false; end if;
  if s.open_to >= s.open_from then
    return v_time >= s.open_from and v_time <= s.open_to;
  end if;
  -- شفت بيعدّي نص الليل
  return v_time >= s.open_from or v_time <= s.open_to;
end $fn$;

-- بيانات المتجر للعميل: الاسم، اللوجو، المناطق، طرق الدفع، وحالة الفتح
create or replace function public.online_store_info(p_slug text)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; s public.online_settings; st public.stores; v_zones jsonb; v_pay jsonb; v_open boolean;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then
    return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي');
  end if;
  select * into s from public.online_settings where store_id = v_store;
  select * into st from public.stores where id = v_store;
  v_open := public.online_is_open(v_store);
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'fee', z.fee,
            'min_order', z.min_order, 'eta', z.eta_minutes) order by z.sort, z.name), '[]'::jsonb)
    into v_zones from public.delivery_zones z
   where z.store_id = v_store and z.active;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'label', m.label, 'kind', m.kind,
            'instructions', m.instructions, 'pos_method', m.pos_method) order by m.sort), '[]'::jsonb)
    into v_pay from public.online_pay_methods m
   where m.store_id = v_store and m.enabled;
  return jsonb_build_object(
    'ok', true,
    'store', jsonb_build_object(
      'name', coalesce(nullif(s.display_name,''), st.name),
      'logo', s.logo_url, 'cover', s.cover_url,
      'phone', coalesce(nullif(s.phone,''), st.phone),
      'whatsapp', s.whatsapp,
      'address', st.address,
      'vat_bp', coalesce(st.vat_bp,1400), 'vat_mode', coalesce(st.vat_mode,'included')),
    'open', v_open,
    'closed_message', s.closed_message,
    'min_order', s.min_order,
    'prep_minutes', s.prep_minutes,
    'show_qty', s.show_qty,
    'delivery_note', s.delivery_note,
    'zones', v_zones,
    'pay_methods', v_pay);
end $fn$;

-- الأصناف المتاحة للبيع أونلاين
create or replace function public.online_catalog(p_slug text)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_show boolean; v_items jsonb; v_cats jsonb;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي'); end if;
  select show_qty into v_show from public.online_settings where store_id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object(
            'id', p.id, 'name', p.name, 'category', coalesce(nullif(p.category,''), 'من غير قسم'),
            'unit', p.unit, 'factor', p.carton_factor, 'price', p.sell_price,
            'in_stock', p.stock_milli > 0,
            'qty_milli', case when coalesce(v_show,false) then p.stock_milli else null end,
            'image', p.image_url) order by p.name), '[]'::jsonb)
    into v_items
    from public.products p
   where p.store_id = v_store and p.active and coalesce(p.online_ok, true) and p.sell_price > 0;
  select coalesce(jsonb_agg(distinct coalesce(nullif(p.category,''), 'من غير قسم')), '[]'::jsonb)
    into v_cats
    from public.products p
   where p.store_id = v_store and p.active and coalesce(p.online_ok, true) and p.sell_price > 0;
  return jsonb_build_object('ok', true, 'items', v_items, 'categories', v_cats);
end $fn$;

-- عمل أوردر: السعر والضريبة والتوصيل بيتحسبوا هنا، مش في المتصفح
create or replace function public.online_place_order(p_slug text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare
  v_store uuid; s public.online_settings; st public.stores;
  v_name text; v_phone text; v_addr text; v_notes text;
  v_zone public.delivery_zones; v_fee bigint := 0; v_min bigint := 0; v_zone_name text;
  v_pm public.online_pay_methods;
  v_item jsonb; v_prod public.products; v_milli bigint; v_line bigint;
  v_sub bigint := 0; v_net bigint; v_vat bigint; v_total bigint;
  v_no int; v_id uuid; v_tok uuid;
  v_recent int;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then
    return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي');
  end if;
  if not public.online_is_open(v_store) then
    return jsonb_build_object('ok', false, 'error', 'المحل مش شغال دلوقتي — جرّب في وقت العمل');
  end if;

  select * into s from public.online_settings where store_id = v_store;
  select * into st from public.stores where id = v_store;

  v_name  := nullif(trim(coalesce(p_payload->>'name','')), '');
  v_phone := nullif(trim(coalesce(p_payload->>'phone','')), '');
  v_addr  := nullif(trim(coalesce(p_payload->>'address','')), '');
  v_notes := nullif(trim(coalesce(p_payload->>'notes','')), '');
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'اكتب اسمك'); end if;
  if v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 8 then
    return jsonb_build_object('ok', false, 'error', 'اكتب رقم موبايل صح');
  end if;
  if v_addr is null then return jsonb_build_object('ok', false, 'error', 'اكتب العنوان'); end if;

  -- حماية بسيطة: نفس الرقم ما يعملش أكتر من 6 أوردرات في الساعة
  select count(*) into v_recent from public.online_orders
   where store_id = v_store and phone = v_phone and created_at > now() - interval '1 hour';
  if v_recent >= 6 then
    return jsonb_build_object('ok', false, 'error', 'بعتّ أوردرات كتير — كلّم المحل أو جرّب بعد شوية');
  end if;

  if coalesce(jsonb_array_length(coalesce(p_payload->'items','[]'::jsonb)), 0) = 0 then
    return jsonb_build_object('ok', false, 'error', 'السلة فاضية');
  end if;

  -- المنطقة ورسومها
  if nullif(p_payload->>'zone_id','') is not null then
    select * into v_zone from public.delivery_zones
     where id = (p_payload->>'zone_id')::uuid and store_id = v_store and active;
    if found then
      v_fee := v_zone.fee;
      v_zone_name := v_zone.name;
      v_min := coalesce(v_zone.min_order, s.min_order, 0);
    end if;
  end if;
  if v_min = 0 then v_min := coalesce(s.min_order, 0); end if;

  -- طريقة الدفع
  if nullif(p_payload->>'pay_method_id','') is not null then
    select * into v_pm from public.online_pay_methods
     where id = (p_payload->>'pay_method_id')::uuid and store_id = v_store and enabled;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'طريقة الدفع دي مش متاحة');
    end if;
  end if;

  -- السطور بأسعار قاعدة البيانات
  for v_item in select * from jsonb_array_elements(p_payload->'items') loop
    v_milli := coalesce((v_item->>'milli')::bigint, 0);
    if v_milli <= 0 then continue; end if;
    select * into v_prod from public.products
     where id = (v_item->>'id')::uuid and store_id = v_store and active and coalesce(online_ok, true);
    if not found then
      return jsonb_build_object('ok', false, 'error', 'صنف مش متاح في المتجر — اعمله تحديث للصفحة');
    end if;
    v_line := round(v_prod.sell_price::numeric * v_milli::numeric / 1000);
    v_sub := v_sub + v_line;
  end loop;

  if v_sub <= 0 then
    return jsonb_build_object('ok', false, 'error', 'السلة فاضية');
  end if;
  if v_sub < v_min then
    return jsonb_build_object('ok', false, 'error', 'الحد الأدنى للأوردر ' || trim(to_char(v_min::numeric/100, 'FM999999990.00')) || ' ج');
  end if;

  v_net := v_sub;
  if coalesce(st.vat_mode,'included') = 'added' then
    v_vat := round(v_net * coalesce(st.vat_bp,1400) / 10000);
    v_total := v_net + v_vat + v_fee;
  else
    v_total := v_net + v_fee;
    v_vat := round(v_net * coalesce(st.vat_bp,1400)::numeric / (10000 + coalesce(st.vat_bp,1400)));
  end if;

  -- رقم أوردر متسلسل لكل فرع
  perform pg_advisory_xact_lock(hashtext('online_orders:' || v_store::text));
  select coalesce(max(order_no), 1000) + 1 into v_no from public.online_orders where store_id = v_store;

  insert into public.online_orders (store_id, order_no, customer_name, phone, address, zone_id, zone_name,
            notes, subtotal, discount, vat, vat_bp, vat_mode, delivery_fee, total, pay_label, pay_kind, pos_method)
  values (v_store, v_no, v_name, v_phone, v_addr, v_zone.id, v_zone_name,
          v_notes, v_sub, 0, v_vat, coalesce(st.vat_bp,1400), coalesce(st.vat_mode,'included'),
          v_fee, v_total, v_pm.label, v_pm.kind, coalesce(v_pm.pos_method,'cash'))
  returning id, track_token into v_id, v_tok;

  for v_item in select * from jsonb_array_elements(p_payload->'items') loop
    v_milli := coalesce((v_item->>'milli')::bigint, 0);
    if v_milli <= 0 then continue; end if;
    select * into v_prod from public.products
     where id = (v_item->>'id')::uuid and store_id = v_store;
    v_line := round(v_prod.sell_price::numeric * v_milli::numeric / 1000);
    insert into public.online_order_items (order_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
    values (v_id, v_store, v_prod.id, v_prod.name, v_prod.unit, v_prod.carton_factor, v_milli, v_prod.sell_price, v_line);
  end loop;

  return jsonb_build_object('ok', true, 'order_no', v_no, 'token', v_tok, 'subtotal', v_sub,
                            'vat', v_vat, 'delivery_fee', v_fee, 'total', v_total,
                            'pay_label', v_pm.label, 'zone', v_zone_name);
end $fn$;

-- متابعة الأوردر بالرقم والتوكن
create or replace function public.online_order_track(p_order_no int, p_token uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare o public.online_orders; v_items jsonb;
begin
  select * into o from public.online_orders where order_no = p_order_no and track_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'الأوردر مش موجود'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'milli', i.milli,
            'price', i.unit_price, 'total', i.line_total) order by i.id), '[]'::jsonb)
    into v_items from public.online_order_items i where i.order_id = o.id;
  return jsonb_build_object('ok', true, 'order_no', o.order_no, 'status', o.status,
    'total', o.total, 'delivery_fee', o.delivery_fee, 'vat', o.vat, 'subtotal', o.subtotal,
    'pay_label', o.pay_label, 'zone', o.zone_name, 'created_at', o.created_at,
    'driver_name', o.driver_name, 'cancel_reason', o.cancel_reason, 'items', v_items);
end $fn$;

grant execute on function public.online_store_info(text) to anon;
grant execute on function public.online_catalog(text) to anon;
grant execute on function public.online_place_order(text, jsonb) to anon;
grant execute on function public.online_order_track(int, uuid) to anon;

-- =====================================================================
-- دوال الكاشير (بجلسة المستخدم)
-- =====================================================================

create or replace function public.pos_online_settings_get(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; s public.online_settings; st public.stores; v_z jsonb; v_p jsonb; v_d jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  select * into st from public.stores where id = v_store;
  select * into s from public.online_settings where store_id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'fee', z.fee, 'min_order', z.min_order,
            'eta', z.eta_minutes, 'active', z.active) order by z.sort, z.name), '[]'::jsonb)
    into v_z from public.delivery_zones z where z.store_id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'label', m.label, 'kind', m.kind, 'pos_method', m.pos_method,
            'instructions', m.instructions, 'enabled', m.enabled) order by m.sort), '[]'::jsonb)
    into v_p from public.online_pay_methods m where m.store_id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'phone', d.phone, 'active', d.active) order by d.sort, d.name), '[]'::jsonb)
    into v_d from public.delivery_drivers d where d.store_id = v_store;
  return jsonb_build_object('ok', true,
    'store_name', st.name,
    'settings', jsonb_build_object(
      'enabled', coalesce(s.enabled,false), 'slug', s.slug,
      'display_name', s.display_name, 'logo_url', s.logo_url, 'cover_url', s.cover_url,
      'phone', s.phone, 'whatsapp', s.whatsapp, 'min_order', coalesce(s.min_order,0),
      'prep_minutes', coalesce(s.prep_minutes,30), 'open_days', coalesce(s.open_days,'{0,1,2,3,4,5,6}'::int[]),
      'open_from', s.open_from, 'open_to', s.open_to, 'closed_message', s.closed_message,
      'show_qty', coalesce(s.show_qty,false), 'delivery_note', s.delivery_note),
    'zones', v_z, 'pay_methods', v_p, 'drivers', v_d);
end $fn$;

create or replace function public.pos_online_settings_save(p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_role text; v_slug text; s jsonb;
begin
  select store_id, role into v_store, v_role from public.require_session(p_token);
  if coalesce(v_role,'') <> 'manager' then
    raise exception 'إعدادات الدليفري محتاجة صلاحية مدير' using errcode = 'P0001';
  end if;
  s := coalesce(p_payload->'settings', '{}'::jsonb);
  insert into public.online_settings (store_id) values (v_store) on conflict (store_id) do nothing;
  v_slug := nullif(trim(coalesce(s->>'slug','')), '');
  if v_slug is null then
    select slug into v_slug from public.online_settings where store_id = v_store;
  end if;
  if v_slug is null then
    -- اللينك الافتراضي = كود المحل نفسه، مش اسم عشوائي
    select lower(regexp_replace(code, '[^a-zA-Z0-9_-]', '-', 'g')) into v_slug
      from public.stores where id = v_store;
    if v_slug is null or exists (select 1 from public.online_settings
        where lower(slug) = v_slug and store_id <> v_store) then
      v_slug := 'shop-' || substr(md5(random()::text || v_store::text), 1, 8);
    end if;
  end if;
  update public.online_settings set
    enabled = coalesce((s->>'enabled')::boolean, enabled),
    slug = v_slug,
    display_name = s->>'display_name',
    logo_url = s->>'logo_url',
    cover_url = s->>'cover_url',
    phone = s->>'phone',
    whatsapp = s->>'whatsapp',
    min_order = coalesce((s->>'min_order')::bigint, min_order),
    prep_minutes = coalesce((s->>'prep_minutes')::int, prep_minutes),
    open_days = coalesce((select array_agg(x::int) from jsonb_array_elements_text(coalesce(s->'open_days','[0,1,2,3,4,5,6]'::jsonb)) x), open_days),
    open_from = nullif(s->>'open_from','')::time,
    open_to = nullif(s->>'open_to','')::time,
    closed_message = s->>'closed_message',
    show_qty = coalesce((s->>'show_qty')::boolean, show_qty),
    delivery_note = s->>'delivery_note',
    updated_at = now()
  where store_id = v_store;
  return public.pos_online_settings_get(p_token);
end $fn$;

create or replace function public.pos_online_zones_save(p_token uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_role text; v_it jsonb; v_i int := 0;
begin
  select store_id, role into v_store, v_role from public.require_session(p_token);
  if coalesce(v_role,'') <> 'manager' then raise exception 'محتاجة صلاحية مدير' using errcode = 'P0001'; end if;
  delete from public.delivery_zones where store_id = v_store;
  for v_it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce(trim(v_it->>'name'),'') = '' then continue; end if;
    insert into public.delivery_zones (store_id, name, fee, min_order, eta_minutes, active, sort)
    values (v_store, trim(v_it->>'name'), coalesce((v_it->>'fee')::bigint,0),
            nullif(v_it->>'min_order','')::bigint, nullif(v_it->>'eta','')::int,
            coalesce((v_it->>'active')::boolean,true), v_i);
    v_i := v_i + 1;
  end loop;
  return public.pos_online_settings_get(p_token);
end $fn$;

create or replace function public.pos_online_pay_save(p_token uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_role text; v_it jsonb; v_i int := 0; v_kind text;
begin
  select store_id, role into v_store, v_role from public.require_session(p_token);
  if coalesce(v_role,'') <> 'manager' then raise exception 'محتاجة صلاحية مدير' using errcode = 'P0001'; end if;
  delete from public.online_pay_methods where store_id = v_store;
  for v_it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce(trim(v_it->>'label'),'') = '' then continue; end if;
    v_kind := coalesce(v_it->>'kind','cash');
    if v_kind not in ('cash','card','wallet','other') then v_kind := 'other'; end if;
    insert into public.online_pay_methods (store_id, label, kind, pos_method, instructions, enabled, sort)
    values (v_store, trim(v_it->>'label'), v_kind, coalesce(nullif(v_it->>'pos_method',''),'cash'),
            v_it->>'instructions', coalesce((v_it->>'enabled')::boolean,true), v_i);
    v_i := v_i + 1;
  end loop;
  return public.pos_online_settings_get(p_token);
end $fn$;

create or replace function public.pos_online_drivers_save(p_token uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_role text; v_it jsonb; v_i int := 0;
begin
  select store_id, role into v_store, v_role from public.require_session(p_token);
  if coalesce(v_role,'') <> 'manager' then raise exception 'محتاجة صلاحية مدير' using errcode = 'P0001'; end if;
  delete from public.delivery_drivers where store_id = v_store;
  for v_it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    if coalesce(trim(v_it->>'name'),'') = '' then continue; end if;
    insert into public.delivery_drivers (store_id, name, phone, active, sort)
    values (v_store, trim(v_it->>'name'), v_it->>'phone', coalesce((v_it->>'active')::boolean,true), v_i);
    v_i := v_i + 1;
  end loop;
  return public.pos_online_settings_get(p_token);
end $fn$;

create or replace function public.pos_online_orders(p_token uuid, p_days int default 2)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_orders jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  select coalesce(jsonb_agg(o.j), '[]'::jsonb) into v_orders from (
    select jsonb_build_object(
      'id', ord.id, 'order_no', ord.order_no, 'status', ord.status,
      'customer_name', ord.customer_name, 'phone', ord.phone, 'address', ord.address,
      'zone_name', ord.zone_name, 'notes', ord.notes,
      'subtotal', ord.subtotal, 'vat', ord.vat, 'delivery_fee', ord.delivery_fee, 'total', ord.total,
      'pay_label', ord.pay_label, 'pos_method', ord.pos_method,
      'driver_name', ord.driver_name, 'cancel_reason', ord.cancel_reason,
      'invoice_no', ord.invoice_no, 'created_at', ord.created_at,
      'items', coalesce((select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'name', i.name,
                 'unit', i.unit, 'factor', i.factor, 'milli', i.milli, 'price', i.unit_price,
                 'total', i.line_total) order by i.id)
                 from public.online_order_items i where i.order_id = ord.id), '[]'::jsonb)
    ) as j
    from public.online_orders ord
    where ord.store_id = v_store and ord.created_at > now() - (greatest(coalesce(p_days,2),1) || ' days')::interval
    order by ord.created_at desc
    limit 300
  ) o;
  return jsonb_build_object('ok', true, 'orders', v_orders);
end $fn$;

create or replace function public.pos_online_order_set(p_token uuid, p_order_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_status text; v_driver public.delivery_drivers;
begin
  select store_id into v_store from public.require_session(p_token);
  v_status := nullif(p_patch->>'status','');
  if v_status is not null and v_status not in ('new','accepted','preparing','on_way','done','cancelled') then
    raise exception 'حالة مش معروفة' using errcode = 'P0001';
  end if;
  if nullif(p_patch->>'driver_id','') is not null then
    select * into v_driver from public.delivery_drivers
     where id = (p_patch->>'driver_id')::uuid and store_id = v_store;
  end if;
  update public.online_orders set
    status = coalesce(v_status, status),
    cancel_reason = case when v_status = 'cancelled' then coalesce(p_patch->>'cancel_reason', cancel_reason) else cancel_reason end,
    driver_id = case when v_driver.id is not null then v_driver.id else driver_id end,
    driver_name = case when v_driver.id is not null then v_driver.name else driver_name end,
    accepted_at = case when v_status = 'accepted' and accepted_at is null then now() else accepted_at end,
    done_at = case when v_status in ('done','cancelled') then now() else done_at end,
    updated_at = now()
  where id = p_order_id and store_id = v_store;
  if not found then raise exception 'الأوردر مش موجود' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.pos_online_order_invoice(p_token uuid, p_order_id uuid, p_register text default '1')
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare
  v_store uuid; v_user uuid; v_role text; o public.online_orders;
  v_reg text; v_no int; v_sale_id uuid; v_item record; v_need bigint;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  select * into o from public.online_orders where id = p_order_id and store_id = v_store for update;
  if not found then raise exception 'الأوردر مش موجود' using errcode = 'P0001'; end if;
  if o.invoice_id is not null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'invoice_no', o.invoice_no, 'total', o.total);
  end if;
  if o.status = 'cancelled' then raise exception 'الأوردر ملغي — مينفعش يتحول لفاتورة' using errcode = 'P0001'; end if;

  v_reg := coalesce(nullif(trim(p_register),''), '1');
  v_sale_id := gen_random_uuid();

  -- المخزون بيتخصم هنا، وقت تحويل الأوردر لفاتورة (زي أي بيع في الكاشير)
  for v_item in select * from public.online_order_items where order_id = o.id loop
    if v_item.product_id is not null then
      v_need := v_item.milli * coalesce(v_item.factor, 1);
      update public.products set stock_milli = stock_milli - v_need, updated_at = now()
       where id = v_item.product_id and store_id = v_store and stock_milli >= v_need;
      if not found then
        raise exception 'المخزون مش كافي في الصنف %', v_item.name using errcode = 'P0001';
      end if;
    end if;
  end loop;

  insert into public.invoice_sequences(store_id, register_id, next_no)
  values (v_store, v_reg, 1001)
  on conflict (store_id, register_id) do nothing;

  update public.invoice_sequences set next_no = next_no + 1
   where store_id = v_store and register_id = v_reg
  returning next_no - 1 into v_no;

  insert into public.sales (id, store_id, register_id, invoice_no, type, shift_id, cashier_id, cashier_name,
                            pay_method, subtotal, discount, vat, vat_bp, vat_mode, total, paid, change)
  values (v_sale_id, v_store, v_reg, v_no, 'sale',
          (select id from public.shifts where store_id = v_store and status = 'open' order by opened_at desc limit 1),
          v_user, 'أونلاين — ' || coalesce(nullif(o.customer_name,''), 'عميل'),
          case when coalesce(o.pos_method,'cash') in ('cash','card','visa','wallet') then o.pos_method else 'cash' end,
          o.subtotal, o.discount, o.vat, o.vat_bp, o.vat_mode, o.total, o.total, 0);

  insert into public.sale_items (sale_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
  select v_sale_id, v_store, i.product_id, i.name, i.unit, i.factor, i.milli, i.unit_price, i.line_total
    from public.online_order_items i where i.order_id = o.id;

  if coalesce(o.delivery_fee,0) > 0 then
    insert into public.sale_items (sale_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
    values (v_sale_id, v_store, null, 'توصيل', 'service', 1, 1000, o.delivery_fee, o.delivery_fee);
  end if;

  update public.online_orders set invoice_id = v_sale_id, invoice_no = v_no, status = 'done',
         done_at = coalesce(done_at, now()), updated_at = now()
   where id = o.id;

  return jsonb_build_object('ok', true, 'invoice_no', v_no, 'total', o.total, 'sale_id', v_sale_id);
end $fn$;

-- أصناف المتجر: إظهار/إخفاء صنف من الأونلاين
create or replace function public.pos_online_items_get(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_rows jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category,
            'price', p.sell_price, 'unit', p.unit, 'online_ok', coalesce(p.online_ok, true)) order by p.name), '[]'::jsonb)
    into v_rows
    from public.products p
   where p.store_id = v_store and p.active;
  return jsonb_build_object('ok', true, 'items', v_rows);
end $fn$;

create or replace function public.pos_online_items_save(p_token uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_role text; v_it jsonb;
begin
  select store_id, role into v_store, v_role from public.require_session(p_token);
  if coalesce(v_role,'') <> 'manager' then raise exception 'محتاجة صلاحية مدير' using errcode = 'P0001'; end if;
  for v_it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    update public.products set online_ok = coalesce((v_it->>'online_ok')::boolean, true), updated_at = now()
     where id = (v_it->>'id')::uuid and store_id = v_store;
  end loop;
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.pos_online_report(p_token uuid, p_days int default 7)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare
  v_store uuid; v_days int; v_from timestamptz;
  v_orders int; v_done int; v_cancelled int; v_open int;
  v_revenue bigint; v_fees bigint; v_avg bigint;
  v_online_sales bigint; v_cashier_sales bigint;
  v_drivers jsonb; v_days_json jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  v_days := greatest(coalesce(p_days,7),1);
  v_from := now() - (v_days || ' days')::interval;

  select count(*),
         count(*) filter (where status = 'done'),
         count(*) filter (where status = 'cancelled'),
         count(*) filter (where status not in ('done','cancelled')),
         coalesce(sum(total) filter (where status <> 'cancelled'), 0),
         coalesce(sum(delivery_fee) filter (where status <> 'cancelled'), 0)
    into v_orders, v_done, v_cancelled, v_open, v_revenue, v_fees
    from public.online_orders
   where store_id = v_store and created_at >= v_from;

  v_avg := case when v_done > 0 then round(v_revenue::numeric / greatest(v_done,1)) else 0 end;

  select coalesce(sum(s.total),0) into v_online_sales
    from public.online_orders o join public.sales s on s.id = o.invoice_id
   where o.store_id = v_store and s.created_at >= v_from and not s.void;

  select coalesce(sum(s.total),0) into v_cashier_sales
    from public.sales s
   where s.store_id = v_store and s.created_at >= v_from and not s.void and s.type = 'sale'
     and not exists (select 1 from public.online_orders o where o.invoice_id = s.id);

  select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'count', d.cnt, 'revenue', d.rev) order by d.cnt desc), '[]'::jsonb)
    into v_drivers
    from (select coalesce(nullif(o.driver_name,''),'من غير طيار') as name, count(*) as cnt,
                 coalesce(sum(o.total),0) as rev
            from public.online_orders o
           where o.store_id = v_store and o.created_at >= v_from and o.status = 'done'
           group by 1) d;

  select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'count', x.cnt, 'revenue', x.rev) order by x.day), '[]'::jsonb)
    into v_days_json
    from (select to_char(date_trunc('day', o.created_at at time zone 'Africa/Cairo'), 'YYYY-MM-DD') as day,
                 count(*) as cnt, coalesce(sum(o.total) filter (where o.status <> 'cancelled'),0) as rev
            from public.online_orders o
           where o.store_id = v_store and o.created_at >= v_from
           group by 1) x;

  return jsonb_build_object('ok', true, 'days', v_days,
    'orders', v_orders, 'done', v_done, 'cancelled', v_cancelled, 'open', v_open,
    'revenue', v_revenue, 'delivery_fees', v_fees, 'avg_order', v_avg,
    'online_sales', v_online_sales, 'cashier_sales', v_cashier_sales,
    'drivers', v_drivers, 'by_day', v_days_json);
end $fn$;

grant execute on function public.pos_online_order_invoice(uuid, uuid, text) to anon;

-- =====================================================================
-- الصلاحيات: دوال الكاشير بتتنادى بمفتاح anon مع توكن الجلسة (زي باقي pos_*)
-- =====================================================================
grant execute on function public.pos_online_settings_get(uuid) to anon;
grant execute on function public.pos_online_settings_save(uuid, jsonb) to anon;
grant execute on function public.pos_online_zones_save(uuid, jsonb) to anon;
grant execute on function public.pos_online_pay_save(uuid, jsonb) to anon;
grant execute on function public.pos_online_drivers_save(uuid, jsonb) to anon;
grant execute on function public.pos_online_orders(uuid, int) to anon;
grant execute on function public.pos_online_order_set(uuid, uuid, jsonb) to anon;
grant execute on function public.pos_online_items_get(uuid) to anon;
grant execute on function public.pos_online_items_save(uuid, jsonb) to anon;
grant execute on function public.pos_online_report(uuid, int) to anon;
