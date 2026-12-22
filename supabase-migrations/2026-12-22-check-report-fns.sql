select proname from pg_proc where pronamespace='public'::regnamespace and proname like 'pos_report%' order by proname;
select count(*) as sales, min(s.created_at) as first_sale, max(s.created_at) as last_sale from public.sales s join public.stores st on st.id=s.store_id where st.code='supermarket';
