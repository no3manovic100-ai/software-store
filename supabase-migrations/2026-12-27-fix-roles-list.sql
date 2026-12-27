create or replace function public.pos_roles_list(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $$
declare v_s uuid; v_u uuid;
begin select * into v_s,v_u from public.require_perm(p_token,'manage_roles');
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'is_system',r.is_system,
  'perms',coalesce((select jsonb_agg(rp.perm) from public.role_permissions rp where rp.role_id=r.id),'[]'::jsonb),
  'users',(select count(*) from public.store_users u where u.role_id=r.id)) order by r.created_at)
  from public.store_roles r where r.store_id=v_s),'[]'::jsonb);
end $$;
grant execute on function public.pos_roles_list(uuid) to anon, authenticated, service_role;
