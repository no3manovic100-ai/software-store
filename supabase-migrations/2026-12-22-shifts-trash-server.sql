create or replace function public.pos_shifts_list(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  return coalesce((select jsonb_agg(to_jsonb(sh) order by sh.closed_at desc)
    from (select * from public.shifts where store_id=v_store and status='closed' order by closed_at desc limit 100) sh), '[]'::jsonb);
end $fn$;
create or replace function public.pos_deleted_sales(p_token uuid)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'view_reports');
  return coalesce((select jsonb_agg(x order by x->>'deleted_at' desc) from (
    select to_jsonb(s) || jsonb_build_object(
      'items', coalesce((select jsonb_agg(to_jsonb(i)) from public.sale_items i where i.sale_id=s.id),'[]'::jsonb)) as x
    from public.sales s where s.store_id=v_store and s.deleted_at is not null
    order by s.deleted_at desc limit 200) q), '[]'::jsonb);
end $fn$;
grant execute on function public.pos_shifts_list(uuid) to anon, authenticated, service_role;
grant execute on function public.pos_deleted_sales(uuid) to anon, authenticated, service_role;
