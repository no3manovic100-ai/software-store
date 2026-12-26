-- إحصائيات المخزن: المباع آخر 30 يوم وآخر بيع لكل صنف
create or replace function public.pos_warehouse_stats(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'inventory_edit');
  return coalesce((
    select jsonb_agg(x) from (
      select si.product_id,
             sum(case when s.created_at >= now() - interval '30 days' and s.type <> 'return'
                      then si.milli * coalesce(si.factor,1) else 0 end) as sold30_milli,
             max(s.created_at) filter (where s.type <> 'return') as last_sale
        from public.sale_items si
        join public.sales s on s.id = si.sale_id
       where si.store_id = v_store and not s.void
       group by si.product_id
    ) x), '[]'::jsonb);
end $$;
grant execute on function public.pos_warehouse_stats(uuid) to anon, authenticated, service_role;
