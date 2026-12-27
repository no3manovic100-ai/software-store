insert into public.permissions(key,name_ar,grp) values
('sell','البيع على الكاشير','selling'),('discount','عمل خصم على الفاتورة','selling'),
('refund','مرتجع','selling'),('exchange','استبدال صنف بصنف','selling'),
('void_sale','إلغاء فاتورة','selling'),('delete_sale','حذف فاتورة','selling'),
('edit_price','تعديل الأسعار','selling'),('customers','العملاء','selling'),
('inventory_edit','تعديل المخزون','inventory'),('receive_stock','استلام مخزون','inventory'),
('purchase_manage','المشتريات والموردين','purchase'),('pay_supplier','الدفع للموردين','purchase'),
('view_cost','عرض التكلفة','money'),('view_profit','عرض الأرباح','money'),
('view_reports','عرض التقارير','reports'),('view_audit','سجل التعديلات','reports'),
('shift_open','فتح وردية','shift'),('shift_close','تقفيل وردية','shift'),
('manage_users','إدارة المستخدمين','admin'),('manage_roles','إدارة الأدوار والصلاحيات','admin'),
('settings','الإعدادات','admin')
on conflict (key) do update set name_ar=excluded.name_ar, grp=excluded.grp;
insert into public.role_permissions(role_id,perm)
select r.id,p.key from public.store_roles r cross join public.permissions p where r.name='مدير'
on conflict do nothing;
