create or replace function public.platform_license_status(p_system_slug text, p_tenant_ref text)
returns jsonb language sql stable security definer set search_path=public as $$
 select coalesce((select jsonb_build_object('status',status,'plan',plan,'ends_at',ends_at,'features',features,
   'active', status in ('active','trial') and (ends_at is null or ends_at>=current_date))
  from public.customer_products where system_slug=p_system_slug and tenant_ref=p_tenant_ref
  order by created_at desc limit 1),
  jsonb_build_object('status','unknown','active',false,'features','{}'::jsonb));
$$;
revoke all on function public.platform_license_status(text,text) from public;
grant execute on function public.platform_license_status(text,text) to anon, authenticated;
