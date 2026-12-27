create or replace function public.pos_machine_force_release(p_token uuid,p_number int,p_pin text) returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $$
declare v_s uuid; v_u uuid;
begin select * into v_s,v_u from public.require_perm(p_token,'manage_users');
 perform public.assert_manager_approval(v_s,p_pin);
 update public.register_claims set released_at=now() where store_id=v_s and register_number=p_number and released_at is null;
 return jsonb_build_object('ok',true);
end $$;
grant execute on function public.pos_machine_force_release(uuid,int,text) to anon,authenticated,service_role;
