update public.store_users u set name='Noaman', role='manager',
 role_id=(select r.id from public.store_roles r where r.store_id=u.store_id and r.name='مدير' limit 1),
 pin_hash=crypt('1234', gen_salt('bf')), active=true, updated_at=now()
from public.stores s where s.id=u.store_id and s.code='supermarket' and u.name='1111';
update public.audit_log set user_name='Noaman' where user_name='محمد نعمان';
update public.sales set cashier_name='Noaman' where cashier_name='محمد نعمان';
update public.stock_moves set user_name='Noaman' where user_name='محمد نعمان';
