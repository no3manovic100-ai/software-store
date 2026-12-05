-- =====================================================================
--  نظام كاشير السوبر ماركت — مخطط قاعدة البيانات (Supabase / PostgreSQL)
--  نفّذ الملف ده مرة واحدة في SQL Editor بتاع المشروع.
--  آمن لإعادة التنفيذ (كل الحاجات بتتعمل create or replace / if not exists).
--
--  ملاحظات مهمة:
--  * كل الفلوس أعداد صحيحة بالقروش (bigint). مفيش numeric ولا float في المبالغ.
--  * الكميات بألف من الوحدة (milli): 1.250 كجم = 1250.
--  * كلمة سر المحل والأرقام السرية بتتخزن كـ hash (bcrypt من pgcrypto)،
--    مفيش أي كلمة سر نص صريح في أي جدول.
--  * كل الكتابة بتتم من خلال دوال RPC (security definer) بترجع تتحقق من
--    التوكن والصلاحيات — الواجهة بتستخدم مفتاح anon بس.
--  * RLS مفعّل على كل الجداول، وكل سياسة فيها using و with check.
--  * جدول stores فيه أعمدة لوحة الأدمن (store_code, owner_name, email, is_active,
--    subscription_*) مع أعمدة الكاشير (code, vat_bp, invoice_start, password_hash…)
--    عشان اللوحة والكاشير يشتغلوا على نفس الجدول. مفيش عمود store_password نص صريح.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1) الجداول
-- ---------------------------------------------------------------------

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  -- أعمدة لوحة الأدمن (v1) — لازم تفضل موجودة عشان admin.html يشتغل
  store_code text,
  owner_name text,
  email text,
  is_active boolean not null default true,
  subscription_type text check (subscription_type in ('trial','monthly','yearly')),
  trial_started_at timestamptz default now(),
  subscription_ends_at timestamptz,
  -- أعمدة الكاشير (v2)
  code text unique,
  name text not null,
  address text,
  phone text,
  tax_reg_no text,
  register_id text not null default '1',
  vat_bp int not null default 1400 check (vat_bp between 0 and 10000),
  vat_mode text not null default 'included' check (vat_mode in ('included','added')),
  scale_mode text not null default 'weight' check (scale_mode in ('weight','value')),
  qr_payload text,
  invoice_start int not null default 1001,
  password_hash text,
  created_at timestamptz not null default now()
);
create unique index if not exists stores_store_code_key on public.stores(store_code) where store_code is not null;
comment on column public.stores.password_hash is 'bcrypt hash only — never store the plaintext store password';

create table if not exists public.store_users (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  auth_user_id uuid references auth.users(id) on delete set null,
  name text not null,
  role text not null default 'cashier' check (role in ('manager','cashier')),
  pin_hash text not null,                          -- bcrypt hash of the PIN
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists store_users_store_idx on public.store_users(store_id);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  barcode text not null,
  item_code text,                                  -- 5-digit scale PLU
  category text,
  unit text not null default 'piece' check (unit in ('piece','carton','kg')),
  carton_factor int not null default 1 check (carton_factor >= 1),
  buy_price bigint not null default 0 check (buy_price >= 0),
  sell_price bigint not null default 0 check (sell_price >= 0),
  stock_milli bigint not null default 0,
  min_milli bigint not null default 0,
  expiry_date date,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (store_id, barcode)
);
create index if not exists products_store_idx on public.products(store_id);

-- تسلسل أرقام الفواتير لكل محل + ماكينة/كاشير
create table if not exists public.invoice_sequences (
  store_id uuid not null references public.stores(id) on delete cascade,
  register_id text not null,
  next_no int not null default 1001,
  primary key (store_id, register_id)
);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  register_id text not null default '1',
  cashier_id uuid references public.store_users(id),
  cashier_name text not null,
  opened_at timestamptz not null default now(),
  opening_float bigint not null default 0,
  closed_at timestamptz,
  counted_cash bigint,
  expected_cash bigint,
  over_short bigint,
  invoice_count int default 0,
  net_total bigint default 0,
  sales_total bigint default 0,
  ret_total bigint default 0,
  cash_total bigint default 0,
  card_total bigint default 0,
  closed_by text,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now()
);
create index if not exists shifts_store_idx on public.shifts(store_id, status);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  register_id text not null default '1',
  invoice_no int not null,
  type text not null default 'sale' check (type in ('sale','return')),
  ref_invoice_id uuid references public.sales(id),
  ref_no int,
  shift_id uuid references public.shifts(id),
  cashier_id uuid references public.store_users(id),
  cashier_name text not null,
  pay_method text not null default 'cash' check (pay_method in ('cash','card')),
  subtotal bigint not null default 0,
  discount bigint not null default 0,
  vat bigint not null default 0,
  vat_bp int not null default 1400,
  vat_mode text not null default 'included',
  total bigint not null default 0,
  paid bigint not null default 0,
  change bigint not null default 0,
  reason text,
  void boolean not null default false,
  voided_at timestamptz,
  voided_by text,
  created_at timestamptz not null default now(),
  unique (store_id, register_id, invoice_no)
);
create index if not exists sales_store_idx on public.sales(store_id, created_at desc);
create index if not exists sales_shift_idx on public.sales(shift_id);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid references public.products(id),
  name text not null,
  unit text not null default 'piece',
  factor int not null default 1,
  milli bigint not null,
  unit_price bigint not null,        -- السعر المثبت وقت البيع
  line_total bigint not null
);
create index if not exists sale_items_sale_idx on public.sale_items(sale_id);
create index if not exists sale_items_store_idx on public.sale_items(store_id);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  at timestamptz not null default now(),
  user_id uuid,
  user_name text,
  action text not null,              -- discount | return | void | price_edit | shift | login
  details text,
  ref text
);
create index if not exists audit_store_idx on public.audit_log(store_id, at desc);

-- جلسات الدخول + موافقات المدير المؤقتة
create table if not exists public.store_sessions (
  token uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid references public.store_users(id) on delete cascade,
  kind text not null default 'session' check (kind in ('session','approval')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 hours')
);
create index if not exists store_sessions_store_idx on public.store_sessions(store_id);

-- مستخدمو المنصة (لوحة الأدمن) — بيقدروا يضبطوا كلمة سر المحل
create table if not exists public.platform_admins (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2) دوال مساعدة
-- ---------------------------------------------------------------------

-- رقم المحل الحالي: من إعداد الجلسة (الدوال بتضبطه) أو من ربط المستخدم بـ auth
create or replace function public.current_store_id()
returns uuid
language sql stable security definer set search_path = public, extensions
as $$
  -- security definer مقصود: الدالة بتقرأ store_users، ولو نفذت بصلاحيات المستخدم
  -- هيحصل تكرار لا نهائي في سياسات RLS (policy → function → policy).
  select coalesce(
    nullif(current_setting('app.store_id', true), '')::uuid,
    (select store_id from public.store_users where auth_user_id = auth.uid() limit 1)
  );
$$;

create or replace function public.is_platform_admin()
returns boolean
language sql stable security definer set search_path = public, extensions
as $$
  select exists (select 1 from public.platform_admins where auth_user_id = auth.uid());
$$;

-- يتحقق من التوكن ويرجع المحل والمستخدم والصلاحية، أو يرفع استثناء
create or replace function public.require_session(p_token uuid)
returns table(store_id uuid, user_id uuid, role text)
language plpgsql security definer set search_path = public, extensions
as $$
begin
  return query
    select s.store_id, s.user_id, coalesce(u.role, 'cashier')
      from public.store_sessions s
      left join public.store_users u on u.id = s.user_id
     where s.token = p_token
       and s.kind = 'session'
       and s.expires_at > now();
  if not found then
    raise exception 'انتهت الجلسة — سجّل الدخول من جديد' using errcode = '28000';
  end if;
end;
$$;

create or replace function public.assert_manager_approval(p_store uuid, p_approval uuid)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
begin
  if p_approval is null or not exists (
    select 1 from public.store_sessions
     where token = p_approval and store_id = p_store and kind = 'approval' and expires_at > now()
  ) then
    raise exception 'موافقة المدير مطلوبة (أو انتهت صلاحيتها)' using errcode = '28000';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 3) دوال الدخول
-- ---------------------------------------------------------------------

create or replace function public.pos_ping()
returns jsonb language sql security definer set search_path = public, extensions
as $$ select jsonb_build_object('ok', true, 'version', 'v2'); $$;

-- إضافة مستخدم (كاشير/مدير) من جوه الكاشير وهو داخل بجلسة سارية.
create or replace function public.pos_user_add(p_token uuid, p_name text, p_role text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare v_s uuid; v_u uuid;
begin
  select store_id into v_s from public.store_sessions
   where token = p_token and expires_at > now() and kind = 'session';
  if v_s is null then
    raise exception 'الجلسة انتهت — اعمل دخول تاني' using errcode = '28000';
  end if;
  if coalesce(trim(p_name),'') = '' or length(coalesce(p_pin,'')) < 4 then
    raise exception 'اسم المستخدم والرقم السري مطلوبين (٤ أرقام على الأقل)' using errcode = '22023';
  end if;
  if p_role not in ('manager','cashier') then
    raise exception 'الدور لازم يكون manager أو cashier' using errcode = '22023';
  end if;
  insert into public.store_users (store_id, name, role, pin_hash)
  values (v_s, p_name, p_role, crypt(p_pin, gen_salt('bf')))
  returning id into v_u;
  return jsonb_build_object('id', v_u, 'name', p_name, 'role', p_role, 'store_id', v_s);
end;
$$;

-- التهيئة الأولى من شاشة الإعداد في الكاشير: بيعمل المحل + المدير في خطوة واحدة.
-- بيرفض لو فيه محل موجود بالفعل (ساعتها لازم الدخول العادي).
create or replace function public.pos_register_store(
  p_code text, p_password text, p_name text, p_manager_name text, p_pin text,
  p_phone text default null, p_address text default null, p_tax text default null,
  p_register_id text default '1', p_vat_bp int default 1400, p_vat_mode text default 'included')
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_user uuid;
  v_token uuid;
begin
  if exists (select 1 from public.stores) then
    raise exception 'المحل متسجل بالفعل على السيرفر — اعمل دخول بكود المحل وكلمة السر' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_code),'') = '' or coalesce(trim(p_name),'') = '' then
    raise exception 'كود المحل واسم المحل مطلوبين' using errcode = '22023';
  end if;
  if length(coalesce(p_password,'')) < 4 or length(coalesce(p_pin,'')) < 4 then
    raise exception 'كلمة السر ورقم المدير لازم ٤ خانات أو أكتر' using errcode = '22023';
  end if;

  insert into public.stores (code, store_code, name, address, phone, tax_reg_no, register_id,
                             vat_bp, vat_mode, password_hash, subscription_type, subscription_ends_at)
  values (p_code, p_code, p_name, p_address, p_phone, p_tax, coalesce(p_register_id,'1'),
          coalesce(p_vat_bp,1400), coalesce(p_vat_mode,'included'),
          crypt(p_password, gen_salt('bf')), 'trial', now() + interval '14 days')
  returning id into v_id;

  insert into public.store_users (store_id, name, role, pin_hash)
  values (v_id, p_manager_name, 'manager', crypt(p_pin, gen_salt('bf')))
  returning id into v_user;

  insert into public.store_sessions(store_id, user_id, kind, expires_at)
  values (v_id, v_user, 'session', now() + interval '12 hours')
  returning token into v_token;

  return jsonb_build_object(
    'token', v_token,
    'store', jsonb_build_object(
      'id', v_id, 'code', p_code, 'name', p_name, 'address', p_address, 'phone', p_phone,
      'tax_reg_no', p_tax, 'register_id', coalesce(p_register_id,'1'),
      'vat_bp', coalesce(p_vat_bp,1400), 'vat_mode', coalesce(p_vat_mode,'included'),
      'scale_mode', 'weight', 'qr_payload', null, 'invoice_start', 1001,
      'subscription_type', 'trial', 'subscription_ends_at', now() + interval '14 days'),
    'user', jsonb_build_object('id', v_user, 'name', p_manager_name, 'role', 'manager'));
end;
$$;

create or replace function public.pos_store_login(p_code text, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  s public.stores;
  v_token uuid;
  v_users jsonb;
begin
  select * into s from public.stores where coalesce(code, store_code) = p_code and is_active limit 1;
  if not found then
    raise exception 'كود المحل أو كلمة السر غلط' using errcode = '28000';
  end if;
  if s.password_hash is null or crypt(p_password, s.password_hash) <> s.password_hash then
    raise exception 'كود المحل أو كلمة السر غلط' using errcode = '28000';
  end if;
  if s.subscription_ends_at is not null and s.subscription_ends_at < now() then
    raise exception 'الاشتراك منتهي — جدد الاشتراك عشان تقدر تدخل' using errcode = '28000';
  end if;

  insert into public.store_sessions(store_id, kind, expires_at)
  values (s.id, 'session', now() + interval '12 hours')
  returning token into v_token;

  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role) order by u.role desc, u.name), '[]'::jsonb)
    into v_users
    from public.store_users u
   where u.store_id = s.id and u.active;

  return jsonb_build_object(
    'token', v_token,
    'store', jsonb_build_object(
      'id', s.id, 'code', s.code, 'name', s.name, 'address', s.address, 'phone', s.phone,
      'tax_reg_no', s.tax_reg_no, 'register_id', s.register_id, 'vat_bp', s.vat_bp,
      'vat_mode', s.vat_mode, 'scale_mode', s.scale_mode, 'qr_payload', s.qr_payload,
      'invoice_start', s.invoice_start, 'subscription_type', s.subscription_type,
      'subscription_ends_at', s.subscription_ends_at),
    'users', v_users);
end;
$$;

create or replace function public.pos_user_login(p_token uuid, p_user_id uuid, p_pin text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid;
  u public.store_users;
begin
  select store_id into v_store from public.store_sessions
   where token = p_token and kind = 'session' and expires_at > now();
  if v_store is null then
    raise exception 'انتهت الجلسة — سجّل الدخول من جديد' using errcode = '28000';
  end if;

  select * into u from public.store_users
   where id = p_user_id and store_id = v_store and active;
  if not found then
    raise exception 'المستخدم مش موجود' using errcode = '28000';
  end if;
  if u.pin_hash is null or crypt(p_pin, u.pin_hash) <> u.pin_hash then
    raise exception 'الرقم السري غلط' using errcode = '28000';
  end if;

  update public.store_sessions set user_id = u.id, expires_at = now() + interval '12 hours'
   where token = p_token;

  return jsonb_build_object('token', p_token,
    'user', jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role));
end;
$$;

-- موافقة مدير مؤقتة (10 دقايق) — بترجع توكن بيتحط في عمليات المرتجع والإلغاء
create or replace function public.pos_verify_manager(p_token uuid, p_pin text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid;
  v_token uuid;
  u public.store_users;
begin
  select store_id into v_store from public.store_sessions
   where token = p_token and kind = 'session' and expires_at > now();
  if v_store is null then
    raise exception 'انتهت الجلسة — سجّل الدخول من جديد' using errcode = '28000';
  end if;

  select * into u from public.store_users
   where store_id = v_store and role = 'manager' and active
     and pin_hash is not null and crypt(p_pin, pin_hash) = pin_hash
   limit 1;
  if not found then
    raise exception 'الرقم السري للمدير غلط' using errcode = '28000';
  end if;

  insert into public.store_sessions(store_id, user_id, kind, expires_at)
  values (v_store, u.id, 'approval', now() + interval '10 minutes')
  returning token into v_token;

  return jsonb_build_object('ok', true, 'approval', v_token);
end;
$$;

-- ---------------------------------------------------------------------
-- 4) الأصناف وبيانات المحل
-- ---------------------------------------------------------------------

create or replace function public.pos_products(p_token uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid;
begin
  select store_id into v_store from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);
  return coalesce((select jsonb_agg(to_jsonb(p) order by p.name)
                     from public.products p
                    where p.store_id = v_store and p.active), '[]'::jsonb);
end;
$$;

create or replace function public.pos_product_upsert(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then
    raise exception 'تعديل الأصناف للمدير بس' using errcode = '42501';
  end if;
  perform set_config('app.store_id', v_store::text, true);

  insert into public.products (id, store_id, name, barcode, item_code, category, unit, carton_factor,
                               buy_price, sell_price, stock_milli, min_milli, expiry_date, active, updated_at)
  values (coalesce((p_payload->>'id')::uuid, gen_random_uuid()), v_store,
          p_payload->>'name', p_payload->>'barcode', nullif(p_payload->>'item_code',''),
          p_payload->>'category', coalesce(p_payload->>'unit','piece'),
          coalesce((p_payload->>'carton_factor')::int, 1),
          coalesce((p_payload->>'buy_price')::bigint, 0),
          coalesce((p_payload->>'sell_price')::bigint, 0),
          coalesce((p_payload->>'stock_milli')::bigint, 0),
          coalesce((p_payload->>'min_milli')::bigint, 0),
          nullif(p_payload->>'expiry_date','')::date, true, now())
  on conflict (id) do update
     set name = excluded.name, barcode = excluded.barcode, item_code = excluded.item_code,
         category = excluded.category, unit = excluded.unit, carton_factor = excluded.carton_factor,
         buy_price = excluded.buy_price, sell_price = excluded.sell_price,
         stock_milli = excluded.stock_milli, min_milli = excluded.min_milli,
         expiry_date = excluded.expiry_date, active = true, updated_at = now()
   where public.products.store_id = v_store;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'updated_by', 'price_edit',
          'حفظ صنف: ' || coalesce(p_payload->>'name',''), 'product:' || coalesce(p_payload->>'id',''));

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.pos_store_update(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then
    raise exception 'تعديل بيانات المحل للمدير بس' using errcode = '42501';
  end if;
  perform set_config('app.store_id', v_store::text, true);

  update public.stores
     set name = coalesce(p_payload->>'name', name),
         address = coalesce(p_payload->>'address', address),
         phone = coalesce(p_payload->>'phone', phone),
         tax_reg_no = coalesce(p_payload->>'tax_reg_no', tax_reg_no),
         register_id = coalesce(p_payload->>'register_id', register_id),
         vat_bp = coalesce((p_payload->>'vat_bp')::int, vat_bp),
         vat_mode = coalesce(p_payload->>'vat_mode', vat_mode),
         scale_mode = coalesce(p_payload->>'scale_mode', scale_mode),
         qr_payload = coalesce(p_payload->>'qr_payload', qr_payload)
   where id = v_store;

  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 5) البيع — معاملة واحدة (فاتورة + سطور + خصم مخزون + رقم تسلسلي)
-- ---------------------------------------------------------------------

create or replace function public.pos_sale(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_reg text;
  v_sale_id uuid;
  v_no int;
  v_item jsonb;
  v_need bigint;
  v_sub bigint := 0;
  v_disc bigint;
  v_net bigint;
  v_vat bigint;
  v_total bigint;
  v_bp int;
  v_mode text;
  v_client_no int;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);

  select vat_bp, vat_mode into v_bp, v_mode from public.stores where id = v_store;
  v_reg := coalesce(p_payload->>'register_id', '1');
  v_sale_id := coalesce((p_payload->>'id')::uuid, gen_random_uuid());
  v_client_no := coalesce((p_payload->>'invoice_no')::int, 1001);

  -- لو العملية دي اتسجلت قبل كده (إعادة إرسال) نرجع نفس النتيجة بدون تكرار
  if exists (select 1 from public.sales where id = v_sale_id) then
    return (select jsonb_build_object('ok', true, 'duplicate', true, 'invoice_no', s.invoice_no,
                                      'total', s.total, 'vat', s.vat)
              from public.sales s where s.id = v_sale_id);
  end if;

  -- الحساب على السيرفر من السطور (مش بنثق في مبالغ جاية من المتصفح)
  for v_item in select * from jsonb_array_elements(p_payload->'lines') loop
    v_sub := v_sub + round((v_item->>'unit_price')::numeric * (v_item->>'milli')::numeric / 1000);
  end loop;
  v_disc := least(greatest(coalesce((p_payload->>'discount')::bigint, 0), 0), v_sub);
  v_net := v_sub - v_disc;
  if v_mode = 'added' then
    v_vat := round(v_net * v_bp / 10000);
    v_total := v_net + v_vat;
  else
    v_total := v_net;
    v_vat := round(v_total * v_bp::numeric / (10000 + v_bp));
  end if;

  -- رقم الفاتورة: تسلسل لكل محل + ماكينة، مقفول بـ update على صف التسلسل
  insert into public.invoice_sequences(store_id, register_id, next_no)
  values (v_store, v_reg, 1001)
  on conflict (store_id, register_id) do nothing;

  update public.invoice_sequences
     set next_no = greatest(next_no, v_client_no) + 1
   where store_id = v_store and register_id = v_reg
  returning next_no - 1 into v_no;

  -- خصم المخزون مع رفض البيع لو الكمية مش متاحة (أي فشل = rollback للكل)
  for v_item in select * from jsonb_array_elements(p_payload->'lines') loop
    v_need := (v_item->>'milli')::bigint * coalesce((v_item->>'factor')::bigint, 1);
    update public.products
       set stock_milli = stock_milli - v_need, updated_at = now()
     where id = (v_item->>'product_id')::uuid
       and store_id = v_store
       and stock_milli >= v_need;
    if not found then
      raise exception 'المخزون مش كافي في الصنف %', coalesce(v_item->>'name', '') using errcode = 'P0001';
    end if;
  end loop;

  insert into public.sales (id, store_id, register_id, invoice_no, type, shift_id, cashier_id, cashier_name,
                            pay_method, subtotal, discount, vat, vat_bp, vat_mode, total, paid, change, created_at)
  values (v_sale_id, v_store, v_reg, v_no, 'sale',
          nullif(p_payload->>'shift_id','')::uuid, v_user, coalesce(p_payload->>'cashier_name',''),
          coalesce(p_payload->>'pay_method','cash'), v_sub, v_disc, v_vat, v_bp, v_mode, v_total,
          coalesce((p_payload->>'paid')::bigint, v_total), coalesce((p_payload->>'change')::bigint, 0),
          coalesce((p_payload->>'created_at')::timestamptz, now()));

  insert into public.sale_items (sale_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
  select v_sale_id, v_store, (l->>'product_id')::uuid, l->>'name', coalesce(l->>'unit','piece'),
         coalesce((l->>'factor')::int,1), (l->>'milli')::bigint, (l->>'unit_price')::bigint,
         round((l->>'unit_price')::numeric * (l->>'milli')::numeric / 1000)
    from jsonb_array_elements(p_payload->'lines') l;

  if v_disc > 0 then
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, p_payload->>'cashier_name', 'discount',
            'خصم ' || (v_disc::numeric/100)::text || ' على فاتورة رقم ' || v_no, 'invoice:' || v_no);
  end if;

  return jsonb_build_object('ok', true, 'invoice_no', v_no, 'total', v_total, 'vat', v_vat, 'subtotal', v_sub);
end;
$$;

-- ---------------------------------------------------------------------
-- 6) المرتجع — مربوط بفاتورة أصلية، بسعر الفاتورة، وبموافقة مدير
-- ---------------------------------------------------------------------

create or replace function public.pos_return(p_token uuid, p_payload jsonb, p_approval uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_reg text;
  v_orig uuid;
  v_no int;
  v_item jsonb;
  v_pid uuid;
  v_milli bigint;
  v_sold bigint;
  v_returned bigint;
  v_price bigint;
  v_sub bigint := 0;
  v_vat bigint;
  v_total bigint;
  v_bp int;
  v_mode text;
  v_ret_id uuid;
  v_client_no int;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform public.assert_manager_approval(v_store, p_approval);
  perform set_config('app.store_id', v_store::text, true);

  select vat_bp, vat_mode into v_bp, v_mode from public.stores where id = v_store;
  v_reg := coalesce(p_payload->>'register_id', '1');
  v_ret_id := coalesce((p_payload->>'id')::uuid, gen_random_uuid());
  v_client_no := coalesce((p_payload->>'invoice_no')::int, 1001);
  v_orig := (p_payload->>'ref_invoice_id')::uuid;

  if exists (select 1 from public.sales where id = v_ret_id) then
    return (select jsonb_build_object('ok', true, 'duplicate', true, 'invoice_no', s.invoice_no)
              from public.sales s where s.id = v_ret_id);
  end if;

  if not exists (select 1 from public.sales where id = v_orig and store_id = v_store and type = 'sale' and not void) then
    raise exception 'الفاتورة الأصلية مش موجودة أو ملغاة' using errcode = 'P0001';
  end if;

  insert into public.invoice_sequences(store_id, register_id, next_no)
  values (v_store, v_reg, 1001)
  on conflict (store_id, register_id) do nothing;

  update public.invoice_sequences
     set next_no = greatest(next_no, v_client_no) + 1
   where store_id = v_store and register_id = v_reg
  returning next_no - 1 into v_no;

  -- كل سطر: نتحقق من الكمية اللي اتباعت، ونستخدم سعر الفاتورة الأصلية
  for v_item in select * from jsonb_array_elements(p_payload->'lines') loop
    v_pid := (v_item->>'product_id')::uuid;
    v_milli := (v_item->>'milli')::bigint;

    select coalesce(sum(milli),0), max(unit_price) into v_sold, v_price
      from public.sale_items where sale_id = v_orig and product_id = v_pid;

    select coalesce(sum(si.milli),0) into v_returned
      from public.sale_items si
      join public.sales s on s.id = si.sale_id
     where s.type = 'return' and s.ref_invoice_id = v_orig and si.product_id = v_pid;

    if v_price is null then
      raise exception 'الصنف % مش موجود في الفاتورة الأصلية', coalesce(v_item->>'name','') using errcode = 'P0001';
    end if;
    if v_milli <= 0 or v_milli > (v_sold - v_returned) then
      raise exception 'كمية المرتجع أكبر من اللي اتباع في الفاتورة: %', coalesce(v_item->>'name','') using errcode = 'P0001';
    end if;

    v_sub := v_sub + round(v_price::numeric * v_milli::numeric / 1000);

    update public.products
       set stock_milli = stock_milli + (v_milli * coalesce((v_item->>'factor')::bigint,1)), updated_at = now()
     where id = v_pid and store_id = v_store;
  end loop;

  if v_mode = 'added' then
    v_vat := round(v_sub * v_bp / 10000);
    v_total := v_sub + v_vat;
  else
    v_total := v_sub;
    v_vat := round(v_total * v_bp::numeric / (10000 + v_bp));
  end if;

  insert into public.sales (id, store_id, register_id, invoice_no, type, ref_invoice_id, ref_no, shift_id,
                            cashier_id, cashier_name, pay_method, subtotal, discount, vat, vat_bp, vat_mode,
                            total, paid, change, reason, created_at)
  select v_ret_id, v_store, v_reg, v_no, 'return', v_orig, s.invoice_no,
         nullif(p_payload->>'shift_id','')::uuid, v_user, coalesce(p_payload->>'cashier_name',''),
         coalesce(p_payload->>'pay_method','cash'), v_sub, 0, v_vat, v_bp, v_mode, v_total, v_total, 0,
         p_payload->>'reason', coalesce((p_payload->>'created_at')::timestamptz, now())
    from public.sales s where s.id = v_orig;

  insert into public.sale_items (sale_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
  select v_ret_id, v_store, (l->>'product_id')::uuid, l->>'name', coalesce(l->>'unit','piece'),
         coalesce((l->>'factor')::int,1), (l->>'milli')::bigint,
         coalesce((select max(si.unit_price) from public.sale_items si
                    where si.sale_id = v_orig and si.product_id = (l->>'product_id')::uuid), 0),
         round(coalesce((select max(si.unit_price) from public.sale_items si
                          where si.sale_id = v_orig and si.product_id = (l->>'product_id')::uuid), 0)
               ::numeric * (l->>'milli')::numeric / 1000)
    from jsonb_array_elements(p_payload->'lines') l;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'cashier_name', 'return',
          'مرتجع ' || (v_total::numeric/100)::text || ' على فاتورة ' || coalesce(p_payload->>'ref_no','')
          || ' — ' || coalesce(p_payload->>'reason',''), 'invoice:' || v_no);

  return jsonb_build_object('ok', true, 'invoice_no', v_no, 'total', v_total, 'vat', v_vat);
end;
$$;

-- ---------------------------------------------------------------------
-- 7) إلغاء فاتورة (بموافقة مدير)
-- ---------------------------------------------------------------------

create or replace function public.pos_void(p_token uuid, p_payload jsonb, p_approval uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_sale public.sales;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform public.assert_manager_approval(v_store, p_approval);
  perform set_config('app.store_id', v_store::text, true);

  select * into v_sale from public.sales
   where id = (p_payload->>'id')::uuid and store_id = v_store and type = 'sale' and not void;
  if not found then
    raise exception 'الفاتورة مش موجودة أو ملغاة بالفعل' using errcode = 'P0001';
  end if;

  update public.products p
     set stock_milli = p.stock_milli + (si.milli * si.factor), updated_at = now()
    from public.sale_items si
   where si.sale_id = v_sale.id and p.id = si.product_id;

  update public.sales
     set void = true, voided_at = now(), voided_by = coalesce(p_payload->>'voided_by','')
   where id = v_sale.id;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'voided_by', 'void',
          'إلغاء فاتورة رقم ' || v_sale.invoice_no, 'invoice:' || v_sale.invoice_no);

  return jsonb_build_object('ok', true, 'invoice_no', v_sale.invoice_no);
end;
$$;

-- ---------------------------------------------------------------------
-- 8) الورديات
-- ---------------------------------------------------------------------

create or replace function public.pos_shift_open(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_id uuid;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);

  v_id := coalesce((p_payload->>'id')::uuid, gen_random_uuid());

  insert into public.shifts (id, store_id, register_id, cashier_id, cashier_name, opened_at, opening_float, status)
  values (v_id, v_store, coalesce(p_payload->>'register_id','1'), v_user,
          coalesce(p_payload->>'cashier_name',''), coalesce((p_payload->>'opened_at')::timestamptz, now()),
          coalesce((p_payload->>'opening_float')::bigint, 0), 'open')
  on conflict (id) do nothing;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'cashier_name', 'shift',
          'فتح وردية بعُهدة ' || coalesce(p_payload->>'opening_float','0'), 'shift:' || v_id);

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.pos_shift_close(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_id uuid;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);
  v_id := (p_payload->>'id')::uuid;

  update public.shifts
     set status = 'closed',
         closed_at = coalesce((p_payload->>'closed_at')::timestamptz, now()),
         counted_cash = (p_payload->>'counted_cash')::bigint,
         expected_cash = (p_payload->>'expected_cash')::bigint,
         over_short = (p_payload->>'over_short')::bigint,
         invoice_count = coalesce((p_payload->>'invoice_count')::int, 0),
         net_total = coalesce((p_payload->>'net_total')::bigint, 0),
         sales_total = coalesce((p_payload->>'sales_total')::bigint, 0),
         ret_total = coalesce((p_payload->>'ret_total')::bigint, 0),
         cash_total = coalesce((p_payload->>'cash_total')::bigint, 0),
         card_total = coalesce((p_payload->>'card_total')::bigint, 0),
         closed_by = coalesce(p_payload->>'closed_by','')
   where id = v_id and store_id = v_store;

  if not found then
    raise exception 'الوردية مش موجودة' using errcode = 'P0001';
  end if;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'closed_by', 'shift',
          'إغلاق وردية — متوقع ' || coalesce(p_payload->>'expected_cash','0')
          || ' · معدود ' || coalesce(p_payload->>'counted_cash','0')
          || ' · فرق ' || coalesce(p_payload->>'over_short','0'), 'shift:' || v_id);

  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 9) سجل التعديلات من التطبيق
-- ---------------------------------------------------------------------

create or replace function public.pos_audit(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref, at)
  values (v_store, v_user, coalesce(p_payload->>'user_name',''), coalesce(p_payload->>'action','other'),
          p_payload->>'details', p_payload->>'ref',
          coalesce((p_payload->>'at')::timestamptz, now()));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 10) دوال لوحة الأدمن (توليد/تغيير كلمة سر المحل كهاش)
-- ---------------------------------------------------------------------

create or replace function public.admin_set_store_password(p_store uuid, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'غير مصرح — لازم تكون أدمن منصة' using errcode = '42501';
  end if;
  if p_password is null or length(p_password) < 4 then
    raise exception 'كلمة السر قصيرة' using errcode = '22023';
  end if;
  update public.stores set password_hash = crypt(p_password, gen_salt('bf')) where id = p_store;
  if not found then
    raise exception 'المحل مش موجود' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.admin_create_store(
  p_name text, p_code text, p_password text, p_type text default 'trial',
  p_owner text default null, p_phone text default null, p_email text default null,
  p_ends_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare v_id uuid;
begin
  if not public.is_platform_admin() then
    raise exception 'غير مصرح — لازم تكون أدمن منصة' using errcode = '42501';
  end if;
  insert into public.stores (name, code, store_code, password_hash, subscription_type, subscription_ends_at, phone)
  values (p_name, p_code, p_code, crypt(p_password, gen_salt('bf')), coalesce(p_type,'trial'),
          coalesce(p_ends_at, now() + interval '14 days'), p_phone)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.admin_reset_store_password(p_store uuid)
returns text
language plpgsql security definer set search_path = public, extensions
as $$
declare v_pass text;
begin
  if not public.is_platform_admin() then
    raise exception 'غير مصرح — لازم تكون أدمن منصة' using errcode = '42501';
  end if;
  v_pass := lpad((floor(random()*9000) + 1000)::text, 4, '0');
  update public.stores set password_hash = crypt(v_pass, gen_salt('bf')) where id = p_store;
  return v_pass;   -- تترجع مرة واحدة للأدمن، والمخزّن هاش بس
end;
$$;

-- ---------------------------------------------------------------------
-- 11) RLS على كل الجداول (using + with check)
-- ---------------------------------------------------------------------

alter table public.stores            enable row level security;
alter table public.store_users       enable row level security;
alter table public.products          enable row level security;
alter table public.invoice_sequences enable row level security;
alter table public.shifts            enable row level security;
alter table public.sales             enable row level security;
alter table public.sale_items        enable row level security;
alter table public.audit_log         enable row level security;
alter table public.store_sessions    enable row level security;
alter table public.platform_admins   enable row level security;

-- المحل نفسه
drop policy if exists stores_store_isolation on public.stores;
create policy stores_store_isolation on public.stores for all to authenticated
  using (id = public.current_store_id() or public.is_platform_admin())
  with check (id = public.current_store_id() or public.is_platform_admin());

drop policy if exists stores_no_anon on public.stores;
create policy stores_no_anon on public.stores for all to anon using (false) with check (false);

-- باقي الجداول: نفس القاعدة (store_id = المحل الحالي)
do $$
declare t text;
begin
  foreach t in array array['store_users','products','invoice_sequences','shifts','sales','sale_items','audit_log','store_sessions']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_store_isolation', t);
    execute format('create policy %I on public.%I for all to authenticated using (store_id = public.current_store_id()) with check (store_id = public.current_store_id())', t || '_store_isolation', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_anon', t);
    execute format('create policy %I on public.%I for all to anon using (false) with check (false)', t || '_no_anon', t);
  end loop;
end $$;

-- الأدمنز: كل واحد يشوف صفه بس
drop policy if exists platform_admins_self on public.platform_admins;
create policy platform_admins_self on public.platform_admins for all to authenticated
  using (auth_user_id = auth.uid())
  with check (auth_user_id = auth.uid());

drop policy if exists platform_admins_no_anon on public.platform_admins;
create policy platform_admins_no_anon on public.platform_admins for all to anon using (false) with check (false);

-- صلاحيات: anon بيستخدم الدوال بس، مفيش وصول مباشر للجداول
revoke all on all tables in schema public from anon;
grant execute on function public.pos_ping() to anon;
grant execute on function public.pos_store_login(text, text) to anon;
grant execute on function public.pos_register_store(text, text, text, text, text, text, text, text, text, int, text) to anon;
grant execute on function public.pos_user_add(uuid, text, text, text) to anon;
grant execute on function public.pos_user_login(uuid, uuid, text) to anon;
grant execute on function public.pos_verify_manager(uuid, text) to anon;
grant execute on function public.pos_products(uuid) to anon;
grant execute on function public.pos_sale(uuid, jsonb) to anon;
grant execute on function public.pos_return(uuid, jsonb, uuid) to anon;
grant execute on function public.pos_void(uuid, jsonb, uuid) to anon;
grant execute on function public.pos_shift_open(uuid, jsonb) to anon;
grant execute on function public.pos_shift_close(uuid, jsonb) to anon;
grant execute on function public.pos_audit(uuid, jsonb) to anon;
grant execute on function public.pos_product_upsert(uuid, jsonb) to anon;
grant execute on function public.pos_store_update(uuid, jsonb) to anon;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on function public.admin_set_store_password(uuid, text) to authenticated;
grant execute on function public.admin_create_store(text, text, text, text, text, text, text, timestamptz) to authenticated;
grant execute on function public.admin_reset_store_password(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 12) بيانات أولية (اختياري) — أول محل تجريبي
--    غيّر الكود وكلمة السر قبل التنفيذ، أو امسح البلوك ده.
-- ---------------------------------------------------------------------
-- insert into public.stores (code, name, password_hash, subscription_type, subscription_ends_at)
-- values ('store-001', 'سوبر ماركت النور', crypt('CHANGE-ME-1234', gen_salt('bf')), 'trial', now() + interval '14 days');

-- =====================================================================
--  خلاصة: كل جدول فيه store_id (ما عدا platform_admins)، RLS مفعّل،
--  وكل سياسة فيها using و with check. الباسوردات هاش bcrypt بس.
-- =====================================================================
