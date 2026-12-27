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
insert into public.permissions(key,name_ar,grp) values
('delete_product','حذف صنف','inventory'),('stock_adjust','تعديل كمية المخزون يدويًا','inventory'),
('open_drawer','فتح درج الكاش','shift'),('cash_withdraw','سحب فلوس من الصندوق','shift'),
('cash_add','إضافة فلوس للصندوق','shift'),('day_close','تقفيل اليوم','shift'),
('sell_credit','البيع بالآجل','selling'),('customer_collect','تحصيل من العملاء','selling'),
('credit_limit_edit','تعديل سقف الائتمان','selling'),('print_reports','طباعة التقارير','reports'),
('export_excel','تصدير Excel','reports'),('purchase_cancel','إلغاء فاتورة شراء','purchase'),
('supplier_return','مرتجع للمورد','purchase'),('edit_sale','تعديل فاتورة بيع','selling'),
('edit_sale_payment','تعديل طريقة دفع فاتورة','selling'),('delivery_manage','إدارة الدليفري','general'),
('promotions','العروض والخصومات الخاصة','selling'),('price_labels','ملصقات الأسعار','inventory'),
('backup_restore','النسخة الاحتياطية والاسترجاع','admin'),('view_all_branches','رؤية كل الفروع','admin')
on conflict (key) do update set name_ar=excluded.name_ar, grp=excluded.grp;
insert into public.role_permissions(role_id,perm)
select r.id,p.key from public.store_roles r cross join public.permissions p where r.name='مدير'
on conflict do nothing;
