-- صلاحيات الجداول لدور authenticated (RLS بيعزل كل جيم عن التاني)
do $$
declare t text;
begin
  foreach t in array array['tenants','branches','staff','members','plans','subscriptions','freezes','payments','shifts','checkins','trainers','classes','bookings','pt_packages','pt_sessions','products','pos_orders','leads','whatsapp_templates','whatsapp_log','audit_log']
  loop
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;
