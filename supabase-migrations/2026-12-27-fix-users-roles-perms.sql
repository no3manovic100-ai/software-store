create or replace function public.pos_users_list(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_s uuid; v_u uuid;
begin select * into v_s,v_u from public.require_perm(p_token,'manage_users');
 return coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'role',u.role,'role_id',u.role_id,'role_name',coalesce(r.name,case when u.role='manager' then 'مدير' else 'كاشير' end),'is_manager',u.role='manager','active',u.active,'created_at',u.created_at) order by u.created_at) from public.store_users u left join public.store_roles r on r.id=u.role_id where u.store_id=v_s),'[]'::jsonb);
end $fn$;
create or replace function public.pos_roles_list(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_s uuid; v_u uuid;
begin select * into v_s,v_u from public.require_perm(p_token,'manage_roles');
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'key',r.key,'name',r.name,'is_system',r.is_system,'active',r.active,'perms',coalesce((select jsonb_agg(rp.perm order by rp.perm) from public.role_permissions rp where rp.role_id=r.id),'[]'::jsonb),'users',(select count(*) from public.store_users u where u.role_id=r.id)) order by r.is_system desc,r.created_at) from public.store_roles r where r.store_id=v_s),'[]'::jsonb);
end $fn$;
create or replace function public.pos_perms_list(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_s uuid; v_u uuid;
begin select * into v_s,v_u from public.require_perm(p_token,'manage_roles');
 return coalesce((select jsonb_agg(jsonb_build_object('key',key,'name',name_ar,'grp',grp)) from public.permissions),'[]'::jsonb);
end $fn$;
grant execute on function public.pos_users_list(uuid) to anon,authenticated,service_role;
grant execute on function public.pos_roles_list(uuid) to anon,authenticated,service_role;
grant execute on function public.pos_perms_list(uuid) to anon,authenticated,service_role;
