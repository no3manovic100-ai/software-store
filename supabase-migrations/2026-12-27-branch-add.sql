create or replace function public.pos_branch_add(p_token uuid, p_name text, p_code text, p_address text, p_phone text)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $$
declare v_store uuid; v_grp uuid; v_id uuid; v_code text;
begin
  select store_id into v_store from public.require_session(p_token);
  perform public.require_perm(p_token,'settings');
  select coalesce(branch_group_id,id) into v_grp from public.stores where id=v_store;
  update public.stores set branch_group_id=v_grp where id=v_store and branch_group_id is null;
  v_code := nullif(trim(coalesce(p_code,'')),'');
  if v_code is null then v_code := 'br-'||substr(md5(random()::text),1,6); end if;
  insert into public.stores(code, store_code, name, branch_name, branch_group_id, address, phone, is_active, password_hash)
  select v_code, v_code, name, trim(p_name), v_grp, nullif(trim(coalesce(p_address,'')),''), nullif(trim(coalesce(p_phone,'')),''), true, password_hash
  from public.stores where id=v_store returning id into v_id;
  return jsonb_build_object('id',v_id,'code',v_code,'name',trim(p_name));
end $$;
grant execute on function public.pos_branch_add(uuid,text,text,text,text) to anon, authenticated, service_role;
