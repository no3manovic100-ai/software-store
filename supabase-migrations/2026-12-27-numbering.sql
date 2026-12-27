-- ترقيم لكل محل: بادئة من الإعدادات + تسلسل واحد على السيرفر لكل الأجهزة
alter table public.stores add column if not exists numbering jsonb not null default '{}'::jsonb;
create table if not exists public.store_sequences(
  store_id uuid not null, kind text not null, day date not null, seq int not null default 0,
  primary key(store_id, kind, day));
alter table public.store_sequences enable row level security;

create or replace function public.pos_numbering_get(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v jsonb;
begin
  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  select coalesce(numbering,'{}'::jsonb) into v from public.stores where id=v_store;
  return v;
end $$;
grant execute on function public.pos_numbering_get(uuid) to anon, authenticated, service_role;

create or replace function public.pos_numbering_save(p_token uuid, p_numbering jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then raise exception 'تعديل الترقيم للمدير بس' using errcode='42501'; end if;
  update public.stores set numbering = coalesce(p_numbering,'{}'::jsonb) where id=v_store;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.pos_numbering_save(uuid, jsonb) to anon, authenticated, service_role;

create or replace function public.pos_next_code(p_token uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v_seq int; v_prefix text; v_day date := (now() at time zone 'Africa/Cairo')::date;
begin
  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  insert into public.store_sequences(store_id,kind,day,seq) values(v_store,p_kind,v_day,1)
  on conflict(store_id,kind,day) do update set seq = public.store_sequences.seq + 1
  returning seq into v_seq;
  select coalesce(nullif(numbering->>p_kind,''), case p_kind when 'stock' then 'SM' when 'shift' then 'JZ' when 'sale' then 'INV' when 'purchase' then 'PUR' when 'return' then 'RET' else 'DOC' end)
    into v_prefix from public.stores where id=v_store;
  return jsonb_build_object('code', v_prefix || '-' || to_char(v_day,'YYYYMMDD') || '-' || lpad(v_seq::text,2,'0'), 'seq', v_seq);
end $$;
grant execute on function public.pos_next_code(uuid, text) to anon, authenticated, service_role;
