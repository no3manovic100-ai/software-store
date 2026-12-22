update public.customer_products
set features = coalesce(features,'{}'::jsonb) || '{"package":"complete","labels":true,"cash_expenses":true,"customer_statement":true,"excel_import":true,"scale_barcode":true,"camera_barcode":true,"multi_machine":true,"profit_reports":true,"online_delivery":true}'::jsonb
where tenant_ref='supermarket'
returning tenant_ref, features;
