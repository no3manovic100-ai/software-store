-- 2026-12-08-62: register claim guard + empty-payload refusal
-- register_claims table, pos_register_claim, and the pos_sale wrapper that enforces both.
create table if not exists public.register_claims(
  store_id uuid not null,
  register_id text not null,
  device_id text not null,
  user_id uuid,
  claimed_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (store_id, register_id)
);
alter table public.register_claims enable row level security;

create or replace function public.pos_register_claim(p_token uuid, p_register_id text, p_device_id text)
returns jsonb language plpgsql security definer set search_path to 'public' as $fn$
declare v_store uuid; v_user uuid; v_role text; v_row public.register_claims;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if p_device_id is null or length(btrim(p_device_id)) = 0 then
    raise exception 'الجهاز مش معرّف' using errcode='P0001';
  end if;
  insert into public.register_claims(store_id, register_id, device_id, user_id)
    values (v_store, coalesce(nullif(btrim(p_register_id),''),'1'), p_device_id, v_user)
    on conflict (store_id, register_id) do nothing;
  select * into v_row from public.register_claims where store_id=v_store and register_id=coalesce(nullif(btrim(p_register_id),''),'1');
  if v_row.device_id <> p_device_id and v_row.last_seen > now() - interval '3 minutes' then
    raise exception 'الماكينة رقم % مفتوحة على جهاز تاني دلوقتي — اقفلها من الجهاز الأول أو استنى ٣ دقايق', v_row.register_id using errcode='P0001';
  end if;
  update public.register_claims set device_id=p_device_id, user_id=v_user, last_seen=now(),
    claimed_at = case when device_id <> p_device_id then now() else claimed_at end
    where store_id=v_store and register_id=v_row.register_id;
  return jsonb_build_object('ok',true,'register_id',v_row.register_id,'device_id',p_device_id);
end $fn$;
grant execute on function public.pos_register_claim(uuid,text,text) to anon, authenticated;

create or replace function public.pos_sale(p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $fn$
declare v_store uuid; v_user uuid; v_role text; v_dev text; v_reg text; v_row public.register_claims;
begin
  perform public.require_perm(p_token, 'sell');
  if p_payload is null or coalesce(jsonb_array_length(p_payload->'lines'), 0) = 0 then
    raise exception 'الفاتورة فاضية — مفيش أصناف، مش هتتسجل' using errcode='P0001';
  end if;
  v_dev := nullif(btrim(coalesce(p_payload->>'device_id','')), '');
  if v_dev is not null then
    v_reg := coalesce(nullif(btrim(p_payload->>'register_id'),''), '1');
    select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
    select * into v_row from public.register_claims where store_id=v_store and register_id=v_reg;
    if found and v_row.device_id <> v_dev and v_row.last_seen > now() - interval '3 minutes' then
      raise exception 'الماكينة رقم % مفتوحة على جهاز تاني دلوقتي — البيع من الجهاز ده مرفوض', v_reg using errcode='P0001';
    end if;
  end if;
  return public.pos_sale_impl(p_token, p_payload);
end $fn$;
select 'ok' as applied;
