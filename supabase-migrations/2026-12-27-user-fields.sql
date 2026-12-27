alter table public.store_users add column if not exists username text;
alter table public.store_users add column if not exists phone text;
alter table public.store_users add column if not exists branch text;
create or replace function public.pos_user_fields(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v jsonb;
begin select store_id into v_store from public.require_session(p_token);
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'username',username,'phone',phone,'branch',branch)),'[]'::jsonb) into v from public.store_users where store_id=v_store;
 return v; end $fn$;
create or replace function public.pos_user_fields_save(p_token uuid, p_id uuid, p_username text, p_phone text, p_branch text)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid;
begin select store_id into v_store from public.require_session(p_token);
 update public.store_users set username=nullif(p_username,''), phone=nullif(p_phone,''), branch=nullif(p_branch,'') where id=p_id and store_id=v_store;
 return jsonb_build_object('ok',true); end $fn$;
grant execute on function public.pos_user_fields(uuid) to anon, authenticated, service_role;
grant execute on function public.pos_user_fields_save(uuid,uuid,text,text,text) to anon, authenticated, service_role;
