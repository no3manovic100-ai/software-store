-- .55 — الفروع المتعددة: كل فرع متجر مستقل (مخزون ووردية وخزنة وإعدادات)، والعميل بيبقى على المحل كله
-- مش على فرع واحد، عشان الدين ما يبقاش ملغبط بين الفروع.
-- 1) عمود تجميع الفروع على المتجر (branch_group_id) — أي متجر قديم بيبقى مجموعته نفسه، فسلوكه ما بيتغيرش.
-- 2) عمود branch_group_id على العملاء + تعبئة، ودوال العملاء بتقرأ وتكتب على مستوى المجموعة.
-- 3) دوال جديدة: pos_branches، pos_branch_create، pos_branch_switch، pos_consolidated.
-- كله إضافي: مفيش تغيير في أي عمود موجود ولا في أي مفتاح، والـ RLS زي ما هو.

alter table public.stores add column if not exists branch_group_id uuid;
alter table public.stores add column if not exists branch_name text;
update public.stores set branch_group_id = id where branch_group_id is null;
create index if not exists stores_branch_group_idx on public.stores (branch_group_id);

alter table public.customers add column if not exists branch_group_id uuid;
update public.customers c set branch_group_id = s.branch_group_id
  from public.stores s where s.id = c.store_id and c.branch_group_id is null;
create index if not exists customers_branch_group_idx on public.customers (branch_group_id);

create or replace function public.pos_branches(p_token uuid) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $function$
declare v_store uuid; v_grp uuid; r jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id,
           'name', coalesce(nullif(s.branch_name,''), s.name),
           'store_name', s.name,
           'code', coalesce(s.code, s.store_code),
           'is_current', s.id = v_store) order by coalesce(nullif(s.branch_name,''), s.name)), '[]'::jsonb)
    into r
    from public.stores s
   where coalesce(s.branch_group_id, s.id) = v_grp and s.is_active;
  return jsonb_build_object('group', v_grp, 'branches', r);
end $function$;

create or replace function public.pos_branch_create(p_token uuid, p_name text) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $function$
declare v_store uuid; v_user uuid; v_role text; v_grp uuid; v_new uuid; v_code text; v_cnt int;
begin
  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  select role into v_role from public.store_users where id = v_user;
  if coalesce(v_role,'') <> 'manager' then raise exception 'فتح فرع جديد محتاج صلاحية مدير' using errcode = 'P0001'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception 'اكتب اسم الفرع' using errcode = 'P0001'; end if;
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_store;
  select count(*) into v_cnt from public.stores where coalesce(branch_group_id, id) = v_grp;
  v_code := coalesce((select coalesce(code, store_code) from public.stores where id = v_store), 'store') || '-f' || (v_cnt + 1)::text || substr(md5(random()::text), 1, 3);
  insert into public.stores (store_code, owner_name, email, is_active, subscription_type, trial_started_at, subscription_ends_at,
                             code, name, address, phone, tax_reg_no, register_id, vat_bp, vat_mode, scale_mode, qr_payload,
                             invoice_start, password_hash, recovery_hash, loyalty_earn_per, loyalty_point_value,
                             branch_group_id, branch_name)
  select v_code, s.owner_name, s.email, true, s.subscription_type, s.trial_started_at, s.subscription_ends_at,
         v_code, s.name, s.address, s.phone, s.tax_reg_no, s.register_id, s.vat_bp, s.vat_mode, s.scale_mode, s.qr_payload,
         s.invoice_start, s.password_hash, s.recovery_hash, s.loyalty_earn_per, s.loyalty_point_value,
         v_grp, trim(p_name)
    from public.stores s where s.id = v_store
  returning id into v_new;
  insert into public.store_users (store_id, name, role, pin_hash, active)
  select v_new, u.name, u.role, u.pin_hash, u.active from public.store_users u where u.store_id = v_store and u.active;
  perform public.seed_store_roles(v_new);
  insert into public.categories (store_id, name, active)
  select v_new, c.name, c.active from public.categories c where c.store_id = v_store;
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, '', 'branch_create', 'فتح فرع جديد: ' || trim(p_name), 'store:' || v_new);
  return jsonb_build_object('ok', true, 'store_id', v_new, 'name', trim(p_name), 'code', v_code);
end $function$;

create or replace function public.pos_branch_switch(p_token uuid, p_store_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $function$
declare v_store uuid; v_user uuid; v_grp uuid; v_tgrp uuid; v_name text; v_newuser uuid; v_new uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_store;
  select coalesce(branch_group_id, id) into v_tgrp from public.stores where id = p_store_id and is_active;
  if v_tgrp is null or v_tgrp <> v_grp then raise exception 'الفرع ده مش تابع لنفس المحل' using errcode = 'P0001'; end if;
  if p_store_id = v_store then return jsonb_build_object('ok', true, 'token', p_token, 'store_id', v_store); end if;
  select name into v_name from public.store_users where id = v_user;
  select id into v_newuser from public.store_users where store_id = p_store_id and name = v_name and active limit 1;
  if v_newuser is null then
    insert into public.store_users (store_id, name, role, pin_hash, active)
    select p_store_id, u.name, u.role, u.pin_hash, true from public.store_users u where u.id = v_user
    returning id into v_newuser;
    perform public.seed_store_roles(p_store_id);
  end if;
  insert into public.store_sessions (store_id, user_id, kind, expires_at)
  values (p_store_id, v_newuser, 'session', now() + interval '12 hours')
  returning token into v_new;
  return jsonb_build_object('ok', true, 'token', v_new, 'store_id', p_store_id, 'user_id', v_newuser);
end $function$;

create or replace function public.pos_consolidated(p_token uuid) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $function$
declare v_store uuid; v_grp uuid; v_today date; r jsonb; t jsonb; v_out bigint;
begin
  select store_id into v_store from public.require_session(p_token);
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_store;
  v_today := (now() at time zone 'Africa/Cairo')::date;
  with br as (
    select s.id, coalesce(nullif(s.branch_name,''), s.name) as nm
      from public.stores s
     where coalesce(s.branch_group_id, s.id) = v_grp and s.is_active
  ), row as (
    select b.id, b.nm, b.id = v_store as cur,
           coalesce((select sum(x.total) from public.sales x
                      where x.store_id = b.id and x.type = 'sale' and x.void = false and x.deleted_at is null
                        and x.created_at >= v_today and x.created_at < v_today + 1), 0)::bigint as today_total,
           coalesce((select count(*) from public.sales x
                      where x.store_id = b.id and x.type = 'sale' and x.void = false and x.deleted_at is null
                        and x.created_at >= v_today and x.created_at < v_today + 1), 0)::bigint as today_count,
           coalesce((select sum(case when x.type = 'sale' then x.credit_amount else -x.credit_amount end)
                       from public.sales x
                      where x.store_id = b.id and x.void = false and x.deleted_at is null), 0)::bigint as credit_issued,
           coalesce((select round(sum(p.buy_price::numeric * p.stock_milli / 1000)) from public.products p
                      where p.store_id = b.id and p.active), 0)::bigint as stock_value,
           exists(select 1 from public.shifts sh where sh.store_id = b.id and sh.status = 'open') as shift_open
      from br b
  )
  select jsonb_agg(jsonb_build_object('id', row.id, 'name', row.nm, 'is_current', row.cur,
                                      'today_total', row.today_total, 'today_count', row.today_count,
                                      'credit_issued', row.credit_issued, 'stock_value', row.stock_value,
                                      'shift_open', row.shift_open) order by row.nm),
         jsonb_build_object('today_total', coalesce(sum(row.today_total),0),
                            'today_count', coalesce(sum(row.today_count),0),
                            'credit_issued', coalesce(sum(row.credit_issued),0),
                            'stock_value', coalesce(sum(row.stock_value),0),
                            'branches', count(*))
    into r, t
    from row;
  select coalesce(sum(c.balance),0) into v_out from public.customers c where c.branch_group_id = v_grp and c.active;
  return jsonb_build_object('date', v_today, 'branches', coalesce(r,'[]'::jsonb), 'totals', t, 'credit_outstanding', v_out);
end $function$;

CREATE OR REPLACE FUNCTION public.pos_customers(p_token uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $function$ declare v_store uuid; r jsonb; begin select store_id into v_store from public.require_session(p_token); perform set_config('app.store_id', v_store::text, true); select coalesce(jsonb_agg(jsonb_build_object( 'id', c.id, 'store_id', c.store_id, 'name', c.name, 'phone', c.phone, 'address', c.address, 'notes', c.notes, 'credit_limit', c.credit_limit, 'balance', c.balance, 'points', c.points, 'active', c.active, 'created_at', c.created_at) order by c.name), '[]'::jsonb) into r from public.customers c where c.branch_group_id = (select coalesce(branch_group_id, id) from public.stores where id = v_store); return r; end $function$;
CREATE OR REPLACE FUNCTION public.pos_customer_save_impl(p_token uuid, p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $function$ declare v_store uuid; v_user uuid; v_id uuid; v_row public.customers; begin select store_id, user_id into v_store, v_user from public.require_session(p_token); perform set_config('app.store_id', v_store::text, true); v_id := coalesce((p_payload->>'id')::uuid, gen_random_uuid()); insert into public.customers (id, store_id, branch_group_id, name, phone, address, notes, credit_limit, points, active) values (v_id, v_store, (select coalesce(branch_group_id, id) from public.stores where id = v_store), coalesce(p_payload->>'name',''), nullif(p_payload->>'phone',''), nullif(p_payload->>'address',''), nullif(p_payload->>'notes',''), coalesce((p_payload->>'credit_limit')::bigint, 0), coalesce((p_payload->>'points')::bigint, 0), coalesce((p_payload->>'active')::boolean, true)) on conflict (id) do update set name = excluded.name, phone = excluded.phone, address = excluded.address, notes = excluded.notes, credit_limit = excluded.credit_limit, points = excluded.points, active = excluded.active where public.customers.branch_group_id = (select coalesce(branch_group_id, id) from public.stores where id = v_store) returning * into v_row; if v_row.id is null then raise exception 'العميل مش موجود' using errcode = 'P0001'; end if; insert into public.audit_log(store_id, user_id, user_name, action, details, ref) values (v_store, v_user, coalesce(p_payload->>'user_name',''), 'customer_save', 'حفظ بيانات العميل ' || v_row.name, 'customer:' || v_row.id); return jsonb_build_object('ok', true, 'id', v_row.id, 'name', v_row.name, 'balance', v_row.balance, 'points', v_row.points); end $function$;
CREATE OR REPLACE FUNCTION public.pos_customer_pay_impl(p_token uuid, p_customer_id uuid, p_amount bigint, p_note text DEFAULT NULL::text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $function$ declare v_store uuid; v_user uuid; v_uname text; v_cust text; v_bal bigint; begin select store_id, user_id into v_store, v_user from public.require_session(p_token); perform set_config('app.store_id', v_store::text, true); if p_amount is null or p_amount <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر' using errcode = 'P0001'; end if; select name, balance into v_cust, v_bal from public.customers where id = p_customer_id and branch_group_id = (select coalesce(branch_group_id, id) from public.stores where id = v_store) for update; if not found then raise exception 'العميل مش موجود' using errcode = 'P0001'; end if; if p_amount > v_bal then raise exception 'المبلغ أكبر من المستحق على العميل (%)', round(v_bal::numeric/100,2)::text using errcode = 'P0001'; end if; select name into v_uname from public.store_users where id = v_user; update public.customers set balance = balance - p_amount where id = p_customer_id; insert into public.customer_ledger(store_id, customer_id, kind, amount, note, user_name) values (v_store, p_customer_id, 'payment', -p_amount, coalesce(p_note, 'تحصيل من العميل'), v_uname); insert into public.audit_log(store_id, user_id, user_name, action, details, ref) values (v_store, v_user, v_uname, 'customer_payment', 'تحصيل ' || round(p_amount::numeric/100,2)::text || ' من العميل ' || v_cust, 'customer:' || p_customer_id); return jsonb_build_object('ok', true, 'customer', v_cust, 'balance', v_bal - p_amount); end $function$;

do $do$
declare s text; v_old text; v_new text;
begin
  v_old := 'from public.customers where id = v_cust and store_id = v_store and active';
  v_new := 'from public.customers where id = v_cust and branch_group_id = (select coalesce(branch_group_id, id) from public.stores where id = v_store) and active';
  select pg_get_functiondef(p.oid) into s from pg_proc p where p.proname = 'pos_sale_impl' and pg_get_function_identity_arguments(p.oid) = 'p_token uuid, p_payload jsonb';
  if s is null then raise exception 'sale fn not found'; end if;
  if position(v_old in s) = 0 then raise exception 'sale anchor missing'; end if;
  s := replace(s, v_old, v_new);
  execute s;
end $do$;

do $do$
declare s text; v_old text; v_new text;
begin
  v_old := 'where id = v_cust and store_id = v_store';
  v_new := 'where id = v_cust and branch_group_id = (select coalesce(branch_group_id, id) from public.stores where id = v_store)';
  select pg_get_functiondef(p.oid) into s from pg_proc p where p.proname = 'pos_return' and pg_get_function_identity_arguments(p.oid) = 'p_token uuid, p_payload jsonb, p_approval uuid';
  if s is null then raise exception 'return fn not found'; end if;
  if position(v_old in s) = 0 then raise exception 'return anchor missing'; end if;
  execute replace(s, v_old, v_new);
  select pg_get_functiondef(p.oid) into s from pg_proc p where p.proname = 'pos_exchange' and pg_get_function_identity_arguments(p.oid) = 'p_token uuid, p_payload jsonb, p_approval uuid';
  if s is null then raise exception 'exchange fn not found'; end if;
  if position(v_old in s) = 0 then raise exception 'exchange anchor missing'; end if;
  execute replace(s, v_old, v_new);
end $do$;
