-- ===== مصروفات الصندوق + كشف حساب عميل — 2026-12-20 =====
-- حركات صندوق (مصروف/سحب/تغذية) بالقرش، مربوطة بالوردية،
-- وبتأثر في النقدية المتوقعة. الإدخال من أي مستخدم داخل (العميل
-- بيفرض رقم سر المدير على المصروف والسحب)، والحذف للمدير بس.
-- كشف الحساب: قراءة سجل العميل من السيرفر.
-- آمن يتنفذ أكتر من مرة.

create table if not exists public.cash_moves (
  id uuid not null default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  shift_id uuid,
  kind text not null check (kind in ('expense','withdraw','deposit')),
  category text,
  amount bigint not null check (amount > 0),
  note text,
  receipt_img text,
  user_name text,
  approved_by text,
  status text not null default 'approved',
  created_at timestamp with time zone not null default now(),
  primary key (id)
);
create index if not exists cash_moves_store_idx on public.cash_moves (store_id, created_at desc);
create index if not exists cash_moves_shift_idx on public.cash_moves (shift_id);
alter table public.cash_moves enable row level security;
drop policy if exists cash_moves_no_anon on public.cash_moves;
create policy cash_moves_no_anon on public.cash_moves for all to anon using (false) with check (false);
revoke all on table public.cash_moves from public, anon, authenticated;
grant all on table public.cash_moves to service_role;

create or replace function public.pos_cash_move(p_token uuid, p_payload jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public','extensions'
as $function$
declare v_s uuid; v_u uuid; v_id uuid; v_kind text; v_amt bigint; v_shift uuid;
begin
  select store_id, user_id into v_s, v_u from public.require_session(p_token);
  perform set_config('app.store_id', v_s::text, true);
  v_id := coalesce((p_payload->>'id')::uuid, gen_random_uuid());
  v_kind := p_payload->>'kind';
  v_amt := coalesce((p_payload->>'amount')::bigint, 0);
  v_shift := nullif(p_payload->>'shift_id','')::uuid;
  if v_kind not in ('expense','withdraw','deposit') then
    raise exception 'نوع حركة الصندوق غير صحيح' using errcode='22023';
  end if;
  if v_amt <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر' using errcode='22023'; end if;
  if v_shift is not null and not exists (select 1 from public.shifts where id=v_shift and store_id=v_s) then
    raise exception 'الوردية مش موجودة في المحل ده' using errcode='22023';
  end if;
  if length(coalesce(p_payload->>'receipt_img','')) > 400000 then
    raise exception 'صورة الإيصال كبيرة زيادة' using errcode='22023';
  end if;
  insert into public.cash_moves(id, store_id, shift_id, kind, category, amount, note, receipt_img, user_name, approved_by, status, created_at)
  values (v_id, v_s, v_shift, v_kind, nullif(p_payload->>'category',''), v_amt,
          nullif(p_payload->>'note',''), nullif(p_payload->>'receipt_img',''),
          coalesce(p_payload->>'user_name',''), coalesce(p_payload->>'approved_by',''), 'approved',
          coalesce((p_payload->>'created_at')::timestamptz, now()))
  on conflict (id) do update set kind=excluded.kind, category=excluded.category,
    amount=excluded.amount, note=excluded.note, receipt_img=excluded.receipt_img,
    approved_by=excluded.approved_by
  where public.cash_moves.store_id = v_s;
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_s, v_u, coalesce(p_payload->>'user_name',''), 'cash_move',
          v_kind || ' ' || round(v_amt::numeric/100,2)::text || ' ج', 'cash:' || v_id);
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$function$;

create or replace function public.pos_cash_moves(p_token uuid)
 returns jsonb language plpgsql security definer set search_path to 'public','extensions'
as $function$
declare v_s uuid; r jsonb;
begin
  select store_id into v_s from public.require_session(p_token);
  perform set_config('app.store_id', v_s::text, true);
  select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc), '[]'::jsonb) into r
  from (select * from public.cash_moves where store_id=v_s order by created_at desc limit 500) m;
  return r;
end;
$function$;

create or replace function public.pos_cash_move_delete(p_token uuid, p_id uuid)
 returns jsonb language plpgsql security definer set search_path to 'public','extensions'
as $function$
declare v_s uuid; v_u uuid;
begin
  select store_id, user_id into v_s, v_u from public.require_session(p_token);
  perform set_config('app.store_id', v_s::text, true);
  if not exists (select 1 from public.store_users where id=v_u and store_id=v_s and active and role='manager') then
    raise exception 'حذف حركة الصندوق للمدير بس' using errcode='42501';
  end if;
  delete from public.cash_moves where id=p_id and store_id=v_s;
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_s, v_u, (select name from public.store_users where id=v_u), 'cash_move_delete', 'حذف حركة صندوق', 'cash:' || p_id);
  return jsonb_build_object('ok', true, 'id', p_id, 'deleted', true);
end;
$function$;

create or replace function public.pos_customer_ledger(p_token uuid, p_customer_id uuid)
 returns jsonb language plpgsql security definer set search_path to 'public','extensions'
as $function$
declare v_s uuid; r jsonb;
begin
  select store_id into v_s from public.require_session(p_token);
  perform set_config('app.store_id', v_s::text, true);
  if not exists (select 1 from public.customers where id=p_customer_id
                 and branch_group_id = (select coalesce(branch_group_id,id) from public.stores where id=v_s)) then
    raise exception 'العميل مش موجود' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at), '[]'::jsonb) into r
  from public.customer_ledger l
  where l.customer_id = p_customer_id
    and l.store_id in (select id from public.stores
                       where coalesce(branch_group_id,id) = (select coalesce(branch_group_id,id) from public.stores where id=v_s));
  return r;
end;
$function$;

revoke all on function public.pos_cash_move(uuid,jsonb) from public;
revoke all on function public.pos_cash_moves(uuid) from public;
revoke all on function public.pos_cash_move_delete(uuid,uuid) from public;
revoke all on function public.pos_customer_ledger(uuid,uuid) from public;
grant execute on function public.pos_cash_move(uuid,jsonb) to anon, authenticated, service_role;
grant execute on function public.pos_cash_moves(uuid) to anon, authenticated, service_role;
grant execute on function public.pos_cash_move_delete(uuid,uuid) to anon, authenticated, service_role;
grant execute on function public.pos_customer_ledger(uuid,uuid) to anon, authenticated, service_role;
