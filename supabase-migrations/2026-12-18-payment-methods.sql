-- طرق الدفع كحسابات حقيقية: كل طريقة ليها مفتاحها الخاص في sale_payments.method
-- وsales.pay_method، وعلم "كاش في الدرج" وعلم "آجل على العميل".

create table if not exists public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  key text not null,
  name text not null,
  icon text,
  is_cash boolean not null default false,
  is_credit boolean not null default false,
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  unique (store_id, key)
);

create index if not exists payment_methods_store_idx on public.payment_methods(store_id);

alter table public.payment_methods enable row level security;

drop policy if exists pm_select on public.payment_methods;
create policy pm_select on public.payment_methods for select
  using (store_id in (select id from public.stores where coalesce(branch_group_id, id) = coalesce(branch_group_id, id)));

grant select, insert, update, delete on public.payment_methods to anon, authenticated, service_role;

-- الفواتير القديمة تفضل زي ما هي؛ بنشيل القيد اللي كان بيقصر المفاتيح على الخمسة
alter table public.sale_payments drop constraint if exists sale_payments_method_check;
alter table public.sales drop constraint if exists sales_pay_method_check;

-- قائمة طرق الدفع: بترجع المحفوظة، ولو مفيش بترجع الخمسة الافتراضية
CREATE OR REPLACE FUNCTION public.pos_pay_methods_list(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text; v_out jsonb;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', m.key, 'name', m.name, 'icon', m.icon,
           'is_cash', m.is_cash, 'is_credit', m.is_credit,
           'sort', m.sort, 'active', m.active) order by m.sort, m.name), '[]'::jsonb)
    into v_out
    from public.payment_methods m
   where m.store_id = v_store;
  if v_out = '[]'::jsonb then
    v_out := jsonb_build_array(
      jsonb_build_object('key','cash','name','نقدي','icon','💵','is_cash',true,'is_credit',false,'sort',0,'active',true),
      jsonb_build_object('key','card','name','شبكة','icon','💳','is_cash',false,'is_credit',false,'sort',1,'active',true),
      jsonb_build_object('key','visa','name','فيزا','icon','🏦','is_cash',false,'is_credit',false,'sort',2,'active',true),
      jsonb_build_object('key','wallet','name','محفظة','icon','📱','is_cash',false,'is_credit',false,'sort',3,'active',true),
      jsonb_build_object('key','credit','name','آجل','icon','📝','is_cash',false,'is_credit',true,'sort',4,'active',true));
  end if;
  return jsonb_build_object('methods', v_out);
end $function$;

-- حفظ القائمة (المدير بس). p_payload = { methods: [ {key,name,icon,is_cash,is_credit,sort,active}, ... ] }
CREATE OR REPLACE FUNCTION public.pos_pay_methods_save(p_token text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text; v_item jsonb; v_i int := 0; v_keys text[] := '{}';
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  if v_role <> 'manager' then raise exception 'تعديل طرق الدفع للمدير بس' using errcode = '42501'; end if;
  perform set_config('app.store_id', v_store::text, true);

  for v_item in select * from jsonb_array_elements(coalesce(p_payload->'methods','[]'::jsonb)) loop
    if coalesce(trim(v_item->>'key'),'') = '' then continue; end if;
    v_keys := array_append(v_keys, v_item->>'key');
    insert into public.payment_methods(store_id, key, name, icon, is_cash, is_credit, sort, active, updated_at)
    values (v_store, v_item->>'key', coalesce(nullif(trim(v_item->>'name'),''), v_item->>'key'),
            v_item->>'icon', coalesce((v_item->>'is_cash')::boolean,false),
            coalesce((v_item->>'is_credit')::boolean,false), v_i, coalesce((v_item->>'active')::boolean,true), now())
    on conflict (store_id, key) do update set
      name = excluded.name, icon = excluded.icon, is_cash = excluded.is_cash,
      is_credit = excluded.is_credit, sort = excluded.sort, active = excluded.active, updated_at = now();
    v_i := v_i + 1;
  end loop;

  -- الطرق اللي اتشالت من القائمة بتتقفل (مش بتتمسح) عشان تاريخ الفواتير يفضل مفهوم
  update public.payment_methods set active = false, updated_at = now()
   where store_id = v_store and not (key = any(v_keys));

  return public.pos_pay_methods_list(p_token);
end $function$;

-- تقرير اليوم لكل طريقة دفع على حدة (بما فيها الجديدة). إضافة بس: الدالة القديمة زي ما هي.
CREATE OR REPLACE FUNCTION public.pos_report_day_methods(p_token text, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text; v_grp uuid; v_out jsonb;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_store;

  with pay as (
    select p.method as key,
           case when s.type = 'return' then -p.amount else p.amount end as amount,
           s.id as sale_id, s.type
      from public.sale_payments p join public.sales s on s.id = p.sale_id
     where s.store_id in (select id from public.stores where coalesce(branch_group_id, id) = v_grp)
       and s.created_at >= p_from and s.created_at < p_to
       and s.void is not true and s.deleted_at is null
  ), agg as (
    select key,
           coalesce(sum(amount) filter (where amount > 0), 0) as gross,
           coalesce(sum(-amount) filter (where amount < 0), 0) as returns,
           coalesce(sum(amount), 0) as net,
           count(distinct sale_id) as cnt
      from pay group by key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', a.key,
           'name', coalesce(m.name, a.key),
           'is_cash', coalesce(m.is_cash, a.key = 'cash'),
           'is_credit', coalesce(m.is_credit, a.key = 'credit'),
           'gross', a.gross, 'returns', a.returns, 'net', a.net, 'count', a.cnt)
           order by coalesce(m.sort, 99), a.key), '[]'::jsonb)
    into v_out
    from agg a
    left join public.payment_methods m on m.store_id = v_store and m.key = a.key;

  return jsonb_build_object('methods', v_out);
end $function$;
