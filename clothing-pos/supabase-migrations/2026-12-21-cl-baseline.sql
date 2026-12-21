-- كاشير الملابس (clothing-pos) — baseline كامل لقاعدة البيانات
-- اتولّد 2026-12-21 من مشروع جاهز (usvjempuolhcfqokssby) قبل نقل الملابس لمشروعها المستقل.
-- 17 جدول cl_* + 10 دوال. RLS مفعّل على كل الجداول من غير policies (الدخول من الدوال بس).
create extension if not exists pgcrypto;

create table if not exists public.cl_stores (
  id uuid default gen_random_uuid() not null,
  code text not null,
  name text not null,
  phone text,
  address text,
  tax_reg_no text,
  register_id text default '1'::text,
  vat_bp integer default 1400,
  vat_mode text default 'included'::text,
  pass_hash text not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_stores_code_key UNIQUE (code),
  constraint cl_stores_pkey PRIMARY KEY (id)
);

create table if not exists public.cl_users (
  id uuid default gen_random_uuid() not null,
  store_id uuid not null,
  name text not null,
  role text default 'cashier'::text not null,
  pin_hash text not null,
  active boolean default true,
  created_at timestamptz default now(),
  constraint cl_users_pkey PRIMARY KEY (id),
  constraint cl_users_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_suppliers (
  id uuid not null,
  store_id uuid not null,
  name text not null,
  phone text,
  balance bigint default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_suppliers_pkey PRIMARY KEY (id),
  constraint cl_suppliers_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_activation (
  id integer default 1 not null,
  code_hash text not null,
  active boolean default true,
  created_at timestamptz default now(),
  constraint cl_activation_pkey PRIMARY KEY (id)
);

create table if not exists public.cl_audit (
  id uuid default gen_random_uuid() not null,
  store_id uuid not null,
  action text,
  details text,
  ref text,
  by_name text,
  at timestamptz default now(),
  constraint cl_audit_pkey PRIMARY KEY (id)
);

create table if not exists public.cl_customers (
  id uuid not null,
  store_id uuid not null,
  name text,
  phone text,
  balance bigint default 0,
  points bigint default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_customers_pkey PRIMARY KEY (id),
  constraint cl_customers_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_expenses (
  id uuid not null,
  store_id uuid not null,
  kind text,
  amount bigint default 0,
  note text,
  by_name text,
  created_at timestamptz default now(),
  constraint cl_expenses_pkey PRIMARY KEY (id),
  constraint cl_expenses_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_instalments (
  id uuid not null,
  store_id uuid not null,
  sale_id uuid,
  invoice_no bigint,
  customer_id uuid,
  customer_name text,
  no integer,
  of integer,
  due_at date,
  amount bigint default 0,
  paid_amount bigint default 0,
  paid_at timestamptz,
  status text default 'due'::text,
  collected_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_instalments_pkey PRIMARY KEY (id),
  constraint cl_instalments_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_purchase_items (
  id uuid not null,
  purchase_id uuid not null,
  store_id uuid not null,
  style_id uuid,
  variant_id uuid,
  name text,
  size text,
  color text,
  qty integer default 0,
  unit_cost bigint default 0,
  total bigint default 0,
  constraint cl_purchase_items_pkey PRIMARY KEY (id)
);

create table if not exists public.cl_purchases (
  id uuid not null,
  store_id uuid not null,
  supplier_id uuid,
  supplier_name text,
  invoice_no text,
  date text,
  season text,
  notes text,
  pay_mode text default 'credit'::text,
  pieces integer default 0,
  total_cost bigint default 0,
  discount bigint default 0,
  net bigint default 0,
  created_at timestamptz default now(),
  by_name text,
  constraint cl_purchases_pkey PRIMARY KEY (id),
  constraint cl_purchases_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_reservations (
  id uuid not null,
  store_id uuid not null,
  code text,
  customer_name text,
  customer_phone text,
  items jsonb default '[]'::jsonb,
  total bigint default 0,
  deposit bigint default 0,
  status text default 'active'::text,
  expires_at timestamptz,
  sale_id uuid,
  notes text,
  by_name text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_reservations_pkey PRIMARY KEY (id),
  constraint cl_reservations_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_sale_items (
  id uuid not null,
  sale_id uuid not null,
  store_id uuid not null,
  variant_id uuid,
  name text,
  size text,
  color text,
  milli bigint default 1000,
  unit_price bigint default 0,
  line_total bigint default 0,
  discount bigint default 0,
  constraint cl_sale_items_pkey PRIMARY KEY (id)
);

create table if not exists public.cl_sales (
  id uuid not null,
  store_id uuid not null,
  register_id text default '1'::text,
  invoice_no bigint not null,
  type text default 'sale'::text,
  shift_id uuid,
  cashier_id uuid,
  cashier_name text,
  pay_method text default 'cash'::text,
  payments jsonb,
  subtotal bigint default 0,
  discount bigint default 0,
  vat bigint default 0,
  vat_bp integer default 1400,
  vat_mode text default 'included'::text,
  total bigint default 0,
  paid bigint default 0,
  change bigint default 0,
  credit_amount bigint default 0,
  customer_id uuid,
  customer_name text,
  reservation_id uuid,
  deposit_applied bigint default 0,
  ref_invoice_id uuid,
  reason text,
  created_at timestamptz default now(),
  void boolean default false,
  voided_at timestamptz,
  voided_by text,
  deleted_at timestamptz,
  deleted_by text,
  delete_reason text,
  ref_no bigint,
  credit_rev bigint default 0 not null,
  renumbered_from bigint,
  constraint cl_sales_pkey PRIMARY KEY (id),
  constraint cl_sales_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE,
  constraint cl_sales_store_id_register_id_invoice_no_key UNIQUE (store_id, register_id, invoice_no)
);

create table if not exists public.cl_sessions (
  token uuid default gen_random_uuid() not null,
  store_id uuid not null,
  user_id uuid,
  role text,
  created_at timestamptz default now(),
  expires_at timestamptz default (now() + '90 days'::interval),
  constraint cl_sessions_pkey PRIMARY KEY (token),
  constraint cl_sessions_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE,
  constraint cl_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES cl_users(id) ON DELETE CASCADE
);

create table if not exists public.cl_shifts (
  id uuid not null,
  store_id uuid not null,
  register_id text default '1'::text,
  cashier_id uuid,
  cashier_name text,
  opened_at timestamptz default now(),
  closed_at timestamptz,
  opening_float bigint default 0,
  counted_cash bigint,
  expected_cash bigint,
  over_short bigint,
  status text default 'open'::text,
  constraint cl_shifts_pkey PRIMARY KEY (id),
  constraint cl_shifts_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_styles (
  id uuid not null,
  store_id uuid not null,
  code text,
  name text not null,
  brand text,
  category text,
  season text,
  price bigint default 0,
  cost bigint default 0,
  sizes jsonb default '[]'::jsonb,
  colors jsonb default '[]'::jsonb,
  active boolean default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_styles_pkey PRIMARY KEY (id),
  constraint cl_styles_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create table if not exists public.cl_variants (
  id uuid not null,
  store_id uuid not null,
  style_id uuid,
  code text,
  name text,
  brand text,
  category text,
  size text,
  color text,
  color_hex text,
  barcode text not null,
  sell_price bigint default 0,
  buy_price bigint default 0,
  stock_milli bigint default 0,
  min_milli bigint default 2000,
  active boolean default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint cl_variants_pkey PRIMARY KEY (id),
  constraint cl_variants_store_id_barcode_key UNIQUE (store_id, barcode),
  constraint cl_variants_store_id_fkey FOREIGN KEY (store_id) REFERENCES cl_stores(id) ON DELETE CASCADE
);

create index if not exists cl_sales_store_created_idx on public.cl_sales using btree (store_id, created_at);
create unique index if not exists cl_sales_store_register_invoice_uidx on public.cl_sales using btree (store_id, register_id, invoice_no) where ((invoice_no is not null) and (invoice_no > 0));

alter table public.cl_stores enable row level security;
alter table public.cl_users enable row level security;
alter table public.cl_suppliers enable row level security;
alter table public.cl_activation enable row level security;
alter table public.cl_audit enable row level security;
alter table public.cl_customers enable row level security;
alter table public.cl_expenses enable row level security;
alter table public.cl_instalments enable row level security;
alter table public.cl_purchase_items enable row level security;
alter table public.cl_purchases enable row level security;
alter table public.cl_reservations enable row level security;
alter table public.cl_sale_items enable row level security;
alter table public.cl_sales enable row level security;
alter table public.cl_sessions enable row level security;
alter table public.cl_shifts enable row level security;
alter table public.cl_styles enable row level security;
alter table public.cl_variants enable row level security;

revoke all on table public.cl_stores from public, anon, authenticated;
grant all on table public.cl_stores to service_role;
revoke all on table public.cl_users from public, anon, authenticated;
grant all on table public.cl_users to service_role;
revoke all on table public.cl_suppliers from public, anon, authenticated;
grant all on table public.cl_suppliers to service_role;
revoke all on table public.cl_activation from public, anon, authenticated;
grant all on table public.cl_activation to service_role;
revoke all on table public.cl_audit from public, anon, authenticated;
grant all on table public.cl_audit to service_role;
revoke all on table public.cl_customers from public, anon, authenticated;
grant all on table public.cl_customers to service_role;
revoke all on table public.cl_expenses from public, anon, authenticated;
grant all on table public.cl_expenses to service_role;
revoke all on table public.cl_instalments from public, anon, authenticated;
grant all on table public.cl_instalments to service_role;
revoke all on table public.cl_purchase_items from public, anon, authenticated;
grant all on table public.cl_purchase_items to service_role;
revoke all on table public.cl_purchases from public, anon, authenticated;
grant all on table public.cl_purchases to service_role;
revoke all on table public.cl_reservations from public, anon, authenticated;
grant all on table public.cl_reservations to service_role;
revoke all on table public.cl_sale_items from public, anon, authenticated;
grant all on table public.cl_sale_items to service_role;
revoke all on table public.cl_sales from public, anon, authenticated;
grant all on table public.cl_sales to service_role;
revoke all on table public.cl_sessions from public, anon, authenticated;
grant all on table public.cl_sessions to service_role;
revoke all on table public.cl_shifts from public, anon, authenticated;
grant all on table public.cl_shifts to service_role;
revoke all on table public.cl_styles from public, anon, authenticated;
grant all on table public.cl_styles to service_role;
revoke all on table public.cl_variants from public, anon, authenticated;
grant all on table public.cl_variants to service_role;

-- الدوال (نفس تعريفات المشروع الأصلي)

CREATE OR REPLACE FUNCTION public.cl_activation_check(p_code text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  select exists(select 1 from public.cl_activation where id=1 and active
    and code_hash = extensions.crypt(coalesce(p_code,''), code_hash));
$function$;

CREATE OR REPLACE FUNCTION public.cl_ping()
 RETURNS jsonb
 LANGUAGE sql
AS $function$ select jsonb_build_object('ok',true,'app','style-pos'); $function$;

CREATE OR REPLACE FUNCTION public.cl_products(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare s public.cl_sessions; st jsonb; vr jsonb;
begin
  s := public.cl_session(p_token);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into st from public.cl_styles x where x.store_id = s.store_id and x.active;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into vr from public.cl_variants x where x.store_id = s.store_id and x.active;
  return jsonb_build_object('styles',st,'variants',vr);
end $function$;

CREATE OR REPLACE FUNCTION public.cl_pull(p_token uuid, p_since timestamp with time zone DEFAULT '1970-01-01 00:00:00+00'::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare s public.cl_sessions; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; f jsonb; g jsonb; h jsonb;
begin
  s := public.cl_session(p_token);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into a from public.cl_sales x where x.store_id=s.store_id and x.created_at > p_since;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into b from public.cl_sale_items x where x.store_id=s.store_id and x.sale_id in (select id from public.cl_sales where store_id=s.store_id and created_at > p_since);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into c from public.cl_variants x where x.store_id=s.store_id and x.updated_at > p_since;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into d from public.cl_reservations x where x.store_id=s.store_id and x.updated_at > p_since;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into e from public.cl_styles x where x.store_id=s.store_id and x.updated_at > p_since;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into f from public.cl_customers x where x.store_id=s.store_id and x.updated_at > p_since;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into g from public.cl_suppliers x where x.store_id=s.store_id and x.updated_at > p_since;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into h from public.cl_instalments x where x.store_id=s.store_id and x.updated_at > p_since;
  return jsonb_build_object('sales',a,'sale_items',b,'variants',c,'reservations',d,'styles',e,'customers',f,'suppliers',g,'instalments',h,'now',now());
end $function$;

CREATE OR REPLACE FUNCTION public.cl_push(p_token uuid, p_ops jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare s public.cl_sessions; op jsonb; pl jsonb; n int := 0; by_name text;
begin
  s := public.cl_session(p_token);
  select name into by_name from public.cl_users where id = s.user_id;
  for op in select * from jsonb_array_elements(coalesce(p_ops,'[]'::jsonb)) loop
    pl := op->'payload';
    case op->>'kind'
      when 'style' then
        insert into public.cl_styles(id,store_id,code,name,brand,category,season,price,cost,sizes,colors,active,updated_at)
        values ((pl->>'id')::uuid, s.store_id, pl->>'code', pl->>'name', pl->>'brand', pl->>'category', pl->>'season',
          coalesce((pl->>'price')::bigint,0), coalesce((pl->>'cost')::bigint,0),
          coalesce(pl->'sizes','[]'::jsonb), coalesce(pl->'colors','[]'::jsonb), true, now())
        on conflict (id) do update set code=excluded.code,name=excluded.name,brand=excluded.brand,category=excluded.category,
          season=excluded.season,price=excluded.price,cost=excluded.cost,sizes=excluded.sizes,colors=excluded.colors,updated_at=now();
      when 'variant' then
        insert into public.cl_variants(id,store_id,style_id,code,name,brand,category,size,color,color_hex,barcode,
          sell_price,buy_price,stock_milli,min_milli,active,updated_at)
        values ((pl->>'id')::uuid, s.store_id, nullif(pl->>'style_id','')::uuid, pl->>'code', pl->>'name', pl->>'brand', pl->>'category',
          pl->>'size', pl->>'color', pl->>'color_hex', pl->>'barcode',
          coalesce((pl->>'sell_price')::bigint,0), coalesce((pl->>'buy_price')::bigint,0),
          coalesce((pl->>'stock_milli')::bigint,0), coalesce((pl->>'min_milli')::bigint,2000), true, now())
        on conflict (id) do update set name=excluded.name, size=excluded.size, color=excluded.color, barcode=excluded.barcode,
          sell_price=excluded.sell_price, buy_price=excluded.buy_price, stock_milli=excluded.stock_milli, updated_at=now();
      when 'sale' then
        insert into public.cl_sales(id,store_id,register_id,invoice_no,type,shift_id,cashier_id,cashier_name,pay_method,payments,
          subtotal,discount,vat,vat_bp,vat_mode,total,paid,change,credit_amount,customer_id,customer_name,
          reservation_id,deposit_applied,ref_invoice_id,reason,created_at,void)
        values ((pl->>'id')::uuid, s.store_id, coalesce(pl->>'register_id','1'), (pl->>'invoice_no')::bigint, coalesce(pl->>'type','sale'),
          nullif(pl->>'shift_id','')::uuid, nullif(pl->>'cashier_id','')::uuid, pl->>'cashier_name',
          coalesce(pl->>'pay_method','cash'), pl->'payments',
          coalesce((pl->>'subtotal')::bigint,0), coalesce((pl->>'discount')::bigint,0), coalesce((pl->>'vat')::bigint,0),
          coalesce((pl->>'vat_bp')::int,1400), coalesce(pl->>'vat_mode','included'),
          coalesce((pl->>'total')::bigint,0), coalesce((pl->>'paid')::bigint,0), coalesce((pl->>'change')::bigint,0),
          coalesce((pl->>'credit_amount')::bigint,0), nullif(pl->>'customer_id','')::uuid, pl->>'customer_name',
          nullif(pl->>'reservation_id','')::uuid, coalesce((pl->>'deposit_applied')::bigint,0),
          nullif(pl->>'ref_invoice_id','')::uuid, pl->>'reason', coalesce((pl->>'created_at')::timestamptz, now()),
          coalesce((pl->>'void')::boolean,false))
        on conflict (id) do nothing;
        if found then
          for pl in select * from jsonb_array_elements(coalesce(op->'lines','[]'::jsonb)) loop
            insert into public.cl_sale_items(id,sale_id,store_id,variant_id,name,size,color,milli,unit_price,line_total,discount)
            values (gen_random_uuid(), (pl->>'sale_id')::uuid, s.store_id, nullif(pl->>'variant_id','')::uuid,
              pl->>'name', pl->>'size', pl->>'color', coalesce((pl->>'milli')::bigint,1000),
              coalesce((pl->>'unit_price')::bigint,0), coalesce((pl->>'line_total')::bigint,0), coalesce((pl->>'discount')::bigint,0));
            update public.cl_variants set stock_milli = greatest(0, coalesce(stock_milli,0)
                + (case when coalesce(op->'payload'->>'type','sale') = 'return' then 1 else -1 end) * coalesce((pl->>'milli')::bigint,0)),
              updated_at = now()
              where id = nullif(pl->>'variant_id','')::uuid;
          end loop;
        end if;
      when 'shift' then
        insert into public.cl_shifts(id,store_id,register_id,cashier_id,cashier_name,opened_at,closed_at,opening_float,counted_cash,expected_cash,over_short,status)
        values ((pl->>'id')::uuid, s.store_id, coalesce(pl->>'register_id','1'), nullif(pl->>'cashier_id','')::uuid, pl->>'cashier_name',
          coalesce((pl->>'opened_at')::timestamptz, now()), nullif(pl->>'closed_at','')::timestamptz,
          coalesce((pl->>'opening_float')::bigint,0), nullif(pl->>'counted_cash','')::bigint,
          nullif(pl->>'expected_cash','')::bigint, nullif(pl->>'over_short','')::bigint, coalesce(pl->>'status','open'))
        on conflict (id) do update set closed_at=excluded.closed_at, counted_cash=excluded.counted_cash,
          expected_cash=excluded.expected_cash, over_short=excluded.over_short, status=excluded.status;
      when 'customer' then
        insert into public.cl_customers(id,store_id,name,phone,balance,points,updated_at)
        values ((pl->>'id')::uuid, s.store_id, pl->>'name', pl->>'phone', coalesce((pl->>'balance')::bigint,0), coalesce((pl->>'points')::bigint,0), now())
        on conflict (id) do update set name=excluded.name, phone=excluded.phone, balance=excluded.balance, points=excluded.points, updated_at=now();
      when 'supplier' then
        insert into public.cl_suppliers(id,store_id,name,phone,balance,updated_at)
        values ((pl->>'id')::uuid, s.store_id, pl->>'name', pl->>'phone', coalesce((pl->>'balance')::bigint,0), now())
        on conflict (id) do update set name=excluded.name, phone=excluded.phone, balance=excluded.balance, updated_at=now();
      when 'purchase' then
        insert into public.cl_purchases(id,store_id,supplier_id,supplier_name,invoice_no,date,season,notes,pay_mode,pieces,total_cost,discount,net,created_at,by_name)
        values ((pl->>'id')::uuid, s.store_id, nullif(pl->>'supplier_id','')::uuid, pl->>'supplier_name', pl->>'invoice_no',
          pl->>'date', pl->>'season', pl->>'notes', coalesce(pl->>'pay_mode','credit'), coalesce((pl->>'pieces')::int,0),
          coalesce((pl->>'total_cost')::bigint,0), coalesce((pl->>'discount')::bigint,0), coalesce((pl->>'net')::bigint,0),
          coalesce((pl->>'created_at')::timestamptz, now()), pl->>'by')
        on conflict (id) do nothing;
      when 'reservation' then
        insert into public.cl_reservations(id,store_id,code,customer_name,customer_phone,items,total,deposit,status,expires_at,sale_id,notes,by_name,created_at,updated_at)
        values ((pl->>'id')::uuid, s.store_id, pl->>'code', pl->>'customer_name', pl->>'customer_phone',
          coalesce(pl->'items','[]'::jsonb), coalesce((pl->>'total')::bigint,0), coalesce((pl->>'deposit')::bigint,0),
          coalesce(pl->>'status','active'), nullif(pl->>'expires_at','')::timestamptz, nullif(pl->>'sale_id','')::uuid,
          pl->>'notes', pl->>'by', coalesce((pl->>'created_at')::timestamptz, now()), now())
        on conflict (id) do update set status=excluded.status, sale_id=excluded.sale_id, deposit=excluded.deposit, total=excluded.total, updated_at=now();
      when 'instalment' then
        insert into public.cl_instalments(id,store_id,sale_id,invoice_no,customer_id,customer_name,no,of,due_at,
          amount,paid_amount,paid_at,status,collected_by,updated_at)
        values ((pl->>'id')::uuid, s.store_id, nullif(pl->>'sale_id','')::uuid, nullif(pl->>'invoice_no','')::bigint,
          nullif(pl->>'customer_id','')::uuid, pl->>'customer_name', coalesce((pl->>'no')::int,1), coalesce((pl->>'of')::int,1),
          nullif(pl->>'due_at','')::date, coalesce((pl->>'amount')::bigint,0), coalesce((pl->>'paid_amount')::bigint,0),
          nullif(pl->>'paid_at','')::timestamptz, coalesce(pl->>'status','due'), pl->>'collected_by', now())
        on conflict (id) do update set paid_amount=excluded.paid_amount, paid_at=excluded.paid_at,
          status=excluded.status, collected_by=excluded.collected_by, updated_at=now();
      when 'audit' then
        insert into public.cl_audit(store_id,action,details,ref,by_name,at)
        values (s.store_id, pl->>'action', pl->>'details', pl->>'ref', by_name, coalesce((pl->>'at')::timestamptz, now()));
      else null;
    end case;
    n := n + 1;
  end loop;
  return jsonb_build_object('applied', n);
end $function$;

CREATE OR REPLACE FUNCTION public.cl_session(p_token uuid)
 RETURNS cl_sessions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare s public.cl_sessions;
begin
  select * into s from public.cl_sessions where token = p_token and expires_at > now();
  if s.token is null then raise exception 'الجلسة منتهية — ادخل تاني'; end if;
  return s;
end $function$;

CREATE OR REPLACE FUNCTION public.cl_store_login(p_code text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare st public.cl_stores; tok uuid; us jsonb;
begin
  select * into st from public.cl_stores where code = p_code;
  if st.id is null or st.pass_hash <> extensions.crypt(p_password, st.pass_hash) then
    raise exception 'كود المحل أو كلمة السر غلط';
  end if;
  insert into public.cl_sessions(store_id) values (st.id) returning token into tok;
  select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'role',u.role)) into us
    from public.cl_users u where u.store_id = st.id and u.active;
  return jsonb_build_object('token',tok,
    'store', jsonb_build_object('id',st.id,'code',st.code,'name',st.name,'phone',st.phone,'address',st.address,
      'tax_reg_no',st.tax_reg_no,'register_id',st.register_id,'vat_bp',st.vat_bp,'vat_mode',st.vat_mode),
    'users', coalesce(us,'[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.cl_store_register(p_code text, p_name text, p_password text, p_manager_name text, p_pin text, p_activation text, p_phone text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_tax text DEFAULT NULL::text, p_register_id text DEFAULT '1'::text, p_vat_bp integer DEFAULT 1400, p_vat_mode text DEFAULT 'included'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare st public.cl_stores; us public.cl_users; tok uuid;
begin
  if not public.cl_activation_check(p_activation) then
    raise exception 'كود التفعيل غير صحيح';
  end if;
  if exists(select 1 from public.cl_stores where code = p_code) then
    raise exception 'كود المحل مستخدم بالفعل';
  end if;
  insert into public.cl_stores(code,name,phone,address,tax_reg_no,register_id,vat_bp,vat_mode,pass_hash)
  values (p_code,p_name,p_phone,p_address,p_tax,p_register_id,p_vat_bp,p_vat_mode, extensions.crypt(p_password,extensions.gen_salt('bf')))
  returning * into st;
  insert into public.cl_users(store_id,name,role,pin_hash) values (st.id,p_manager_name,'manager',extensions.crypt(p_pin,extensions.gen_salt('bf')))
  returning * into us;
  insert into public.cl_sessions(store_id,user_id,role) values (st.id,us.id,'manager') returning token into tok;
  return jsonb_build_object('token',tok,
    'store', jsonb_build_object('id',st.id,'code',st.code,'name',st.name,'phone',st.phone,'address',st.address,
      'tax_reg_no',st.tax_reg_no,'register_id',st.register_id,'vat_bp',st.vat_bp,'vat_mode',st.vat_mode),
    'user', jsonb_build_object('id',us.id,'name',us.name,'role',us.role));
end $function$;

CREATE OR REPLACE FUNCTION public.cl_store_register(p_code text, p_name text, p_password text, p_manager_name text, p_pin text, p_activation text, p_phone text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_tax text DEFAULT NULL::text, p_register_id text DEFAULT '1'::text, p_vat_bp integer DEFAULT 1400, p_vat_mode text DEFAULT 'included'::text, p_store_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare st public.cl_stores; us public.cl_users; tok uuid; sid uuid;
begin
  if not public.cl_activation_check(p_activation) then
    raise exception 'كود التفعيل غير صحيح';
  end if;
  if exists(select 1 from public.cl_stores where code = p_code) then
    raise exception 'كود المحل مستخدم بالفعل';
  end if;
  sid := coalesce(p_store_id, gen_random_uuid());
  insert into public.cl_stores(id,code,name,phone,address,tax_reg_no,register_id,vat_bp,vat_mode,pass_hash)
  values (sid,p_code,p_name,p_phone,p_address,p_tax,p_register_id,p_vat_bp,p_vat_mode, crypt(p_password,gen_salt('bf')))
  returning * into st;
  insert into public.cl_users(id,store_id,name,role,pin_hash)
  values (coalesce(p_user_id, gen_random_uuid()), st.id, p_manager_name,'manager',crypt(p_pin,gen_salt('bf')))
  returning * into us;
  insert into public.cl_sessions(store_id,user_id,role) values (st.id,us.id,'manager') returning token into tok;
  return jsonb_build_object('token',tok,
    'store', jsonb_build_object('id',st.id,'code',st.code,'name',st.name,'phone',st.phone,'address',st.address,
      'tax_reg_no',st.tax_reg_no,'register_id',st.register_id,'vat_bp',st.vat_bp,'vat_mode',st.vat_mode),
    'user', jsonb_build_object('id',us.id,'name',us.name,'role',us.role));
end $function$;

CREATE OR REPLACE FUNCTION public.cl_user_login(p_token uuid, p_user_id uuid, p_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare s public.cl_sessions; u public.cl_users;
begin
  select * into s from public.cl_sessions where token = p_token;
  if s.token is null then raise exception 'الجلسة منتهية'; end if;
  select * into u from public.cl_users where id = p_user_id and store_id = s.store_id and active;
  if u.id is null then raise exception 'المستخدم مش موجود'; end if;
  if u.pin_hash <> extensions.crypt(p_pin, u.pin_hash) then raise exception 'الرقم السري غلط'; end if;
  update public.cl_sessions set user_id = u.id, role = u.role where token = p_token;
  return jsonb_build_object('id',u.id,'name',u.name,'role',u.role);
end $function$;

-- صلاحيات تنفيذ الدوال: التطبيق بيندهها بالمفتاح العام
revoke all on function public.cl_activation_check(text) from public;
grant execute on function public.cl_activation_check(text) to anon, authenticated, service_role;
revoke all on function public.cl_ping() from public;
grant execute on function public.cl_ping() to anon, authenticated, service_role;
revoke all on function public.cl_products(uuid) from public;
grant execute on function public.cl_products(uuid) to anon, authenticated, service_role;
revoke all on function public.cl_pull(uuid, timestamptz) from public;
grant execute on function public.cl_pull(uuid, timestamptz) to anon, authenticated, service_role;
revoke all on function public.cl_push(uuid, jsonb) from public;
grant execute on function public.cl_push(uuid, jsonb) to anon, authenticated, service_role;
revoke all on function public.cl_session(uuid) from public;
grant execute on function public.cl_session(uuid) to anon, authenticated, service_role;
revoke all on function public.cl_store_login(text, text) from public;
grant execute on function public.cl_store_login(text, text) to anon, authenticated, service_role;
revoke all on function public.cl_store_register(text, text, text, text, text, text, text, text, text, text, integer, text) from public;
grant execute on function public.cl_store_register(text, text, text, text, text, text, text, text, text, text, integer, text) to anon, authenticated, service_role;
revoke all on function public.cl_store_register(text, text, text, text, text, text, text, text, text, text, integer, text, uuid, uuid) from public;
grant execute on function public.cl_store_register(text, text, text, text, text, text, text, text, text, text, integer, text, uuid, uuid) to anon, authenticated, service_role;
revoke all on function public.cl_user_login(uuid, uuid, text) from public;
grant execute on function public.cl_user_login(uuid, uuid, text) to anon, authenticated, service_role;
