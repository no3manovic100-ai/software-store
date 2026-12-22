create or replace function public.pos_sales_list(p_token uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'view_reports');
  return coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
    select to_jsonb(s) || jsonb_build_object(
      'customer_name', (select c.name from public.customers c where c.id = s.customer_id),
      'items', coalesce((select jsonb_agg(to_jsonb(i)) from public.sale_items i where i.sale_id = s.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(to_jsonb(p)) from public.sale_payments p where p.sale_id = s.id), '[]'::jsonb)
    ) as x
    from public.sales s
    where s.store_id = v_store and s.created_at >= p_from and s.created_at < p_to and s.deleted_at is null
    order by s.created_at desc limit 1000
  ) q), '[]'::jsonb);
end $fn$;
grant execute on function public.pos_sales_list(uuid, timestamptz, timestamptz) to anon, authenticated, service_role;
