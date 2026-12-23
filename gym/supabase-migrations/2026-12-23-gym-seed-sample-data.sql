-- سيستم إدارة الجيم — بيانات تجريبية (عميلين كاملين لاختبار عزل العملاء)
-- يتشغل يدويًا في SQL Editor بتاع مشروع Supabase الخاص بالسيستم ده بس، بعد ملف المخطط.
-- Idempotent: بيمسح العميلين التجريبيين الأول لو موجودين، فتشغيله مرتين ما يكررش البيانات.
-- كل التواريخ نسبية (current_date / now()) فالبيانات تفضل حية في أي وقت يتشغل فيه.
-- ممنوع أسرار أو باسوردات هنا: دي بيانات تجريبية بس، والموظفون من غير حسابات دخول (auth_user_id فاضي).

begin;

-- مسح أي نسخة قديمة من العميلين التجريبيين (بالترتيب العكسي للعلاقات، وبعدين العميل نفسه)
delete from audit_log          where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from whatsapp_log       where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from whatsapp_templates where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from leads              where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from pos_orders         where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from products           where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from pt_sessions        where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from pt_packages        where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from bookings           where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from classes            where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from trainers           where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from checkins           where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from payments           where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from shifts             where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from freezes            where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from subscriptions      where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from plans              where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from members            where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from staff              where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from branches           where tenant_id in (select id from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2'));
delete from tenants where shop_code in ('GYM-TEST-1','GYM-TEST-2');


-- ================= العميل التجريبي 1: جيم الأبطال (GYM-TEST-1) =================
do $$
declare
  t_id uuid; b1 uuid; b2 uuid;
  s_owner uuid; s_mgr uuid; s_rec uuid; s_trainer uuid;
  m uuid[] := '{}'; p uuid[] := '{}'; sub uuid[] := '{}';
  cls uuid[] := '{}'; pt uuid[] := '{}';
  shift_open uuid; shift_closed uuid; tr1 uuid; tr2 uuid; tmp uuid;
begin
  insert into tenants (name, shop_code, phone, whatsapp, settings) values ('جيم الأبطال', 'GYM-TEST-1', '01001234567', '01001234567', '{"currency":"EGP","trial_days":14}'::jsonb) returning id into t_id;
  insert into branches (tenant_id, name, address, whatsapp, hours) values (t_id, 'فرع مدينة نصر', 'شارع مصطفى النحاس، مدينة نصر', '01001234567', '{"open":"06:00","close":"23:00","women_hours":"10:00-14:00"}'::jsonb) returning id into b1;
  insert into branches (tenant_id, name, address, whatsapp, hours) values (t_id, 'فرع مصر الجديدة', 'شارع الحجاز، مصر الجديدة', '01001234568', '{"open":"06:00","close":"23:00","women_hours":"10:00-14:00"}'::jsonb) returning id into b2;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'محمد النعماني', '01001112223', 'owner', '{"see_money":true,"discount":true,"refund":true,"exceptional_entry":true,"export":true}'::jsonb) returning id into s_owner;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'أحمد سامي', '01002223334', 'manager', '{"see_money":true,"discount":true,"refund":false,"exceptional_entry":true,"export":true}'::jsonb) returning id into s_mgr;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'سارة محمود', '01003334445', 'reception', '{"see_money":false,"discount":false,"refund":false,"exceptional_entry":false,"export":false}'::jsonb) returning id into s_rec;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'كريم عادل', '01004445556', 'trainer', '{"see_money":false,"discount":false,"refund":false,"exceptional_entry":false,"export":false}'::jsonb) returning id into s_trainer;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-001', 'أحمد محمود حسن', '01010000001', 'male', date '1995-01-01' + (1 * interval '317 days'), '01010000009', 'ترشيح صديق', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-002', 'محمود علي إبراهيم', '01010000002', 'male', date '1995-01-01' + (2 * interval '317 days'), '01010000009', 'زيارة مباشرة', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-003', 'سارة خالد مصطفى', '01010000003', 'female', date '1995-01-01' + (3 * interval '317 days'), '01010000009', 'انستجرام', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-004', 'يوسف محمد السيد', '01010000004', 'male', date '1995-01-01' + (4 * interval '317 days'), '01010000009', 'فيسبوك', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-005', 'نورهان أحمد علي', '01010000005', 'female', date '1995-01-01' + (5 * interval '317 days'), '01010000009', 'ترشيح صديق', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-006', 'عمر خالد حسن', '01010000006', 'male', date '1995-01-01' + (6 * interval '317 days'), '01010000009', 'زيارة مباشرة', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-007', 'مريم سامح رضوان', '01010000007', 'female', date '1995-01-01' + (7 * interval '317 days'), '01010000009', 'انستجرام', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b2, 'M-008', 'حسن إبراهيم عثمان', '01010000008', 'male', date '1995-01-01' + (8 * interval '317 days'), '01010000009', 'فيسبوك', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b2, 'M-009', 'فاطمة الزهراء محمد', '01010000009', 'female', date '1995-01-01' + (9 * interval '317 days'), '01010000009', 'ترشيح صديق', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b2, 'M-010', 'كريم وليد الشاذلي', '01010000010', 'male', date '1995-01-01' + (10 * interval '317 days'), '01010000019', 'زيارة مباشرة', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, 'شهري', 'duration', 30, null, 600, 100, 7, 1, true) returning id into tmp; p := p || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, '3 شهور', 'duration', 90, null, 1500, 0, 14, 2, true) returning id into tmp; p := p || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, 'سنوي', 'duration', 365, null, 4500, 0, 30, 3, true) returning id into tmp; p := p || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, 'باقة 12 حصة', 'sessions', null, 12, 900, 0, 0, 0, true) returning id into tmp; p := p || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[1], p[1], 600, current_date + -27, current_date + 3, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[2], p[2], 1500, current_date + -30, current_date + 60, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[3], p[1], 600, current_date + -10, current_date + 20, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[4], p[3], 4500, current_date + -100, current_date + 265, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[5], p[4], 900, current_date + -15, current_date + 45, 12, 4, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[6], p[1], 600, current_date + -5, current_date + 25, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[7], p[2], 1500, current_date + -80, current_date + 10, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[8], p[1], 600, current_date + -35, current_date + -5, null, 0, 'expired', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[9], p[1], 600, current_date + -60, current_date + -30, null, 0, 'expired', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[10], p[2], 1500, current_date + -40, current_date + 64, null, 0, 'frozen', s_rec) returning id into tmp; sub := sub || tmp;
  insert into freezes (tenant_id, subscription_id, from_date, to_date, reason) values (t_id, sub[10], current_date - 2, current_date + 12, 'سفر');
  insert into shifts (tenant_id, branch_id, staff_id, opened_at, closed_at, expected_cash, counted_cash, note) values (t_id, b1, s_rec, now() - interval '1 day 2 hours', now() - interval '1 day', 2400, 2400, 'وردية امبارح مقفولة') returning id into shift_closed;
  insert into shifts (tenant_id, branch_id, staff_id, opened_at, note) values (t_id, b1, s_rec, date_trunc('day', now()) + interval '8 hours', 'وردية النهاردة مفتوحة') returning id into shift_open;
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[1], sub[1], 'subscription', 'cash', 600, 0, null, 1001, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '1 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[2], sub[2], 'subscription', 'instapay', 1500, 0, null, 1002, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '1 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[3], sub[3], 'subscription', 'wallet', 300, 300, current_date + 7, 1003, 'دفعة أولى والباقي مديونية', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[4], sub[4], 'subscription', 'cash', 4500, 0, null, 1004, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '2 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[5], sub[5], 'subscription', 'instapay', 900, 0, null, 1005, 'تحصيل اشتراك', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[6], sub[6], 'subscription', 'cash', 600, 0, null, 1006, 'تحصيل اشتراك', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[7], sub[7], 'subscription', 'wallet', 1000, 500, current_date + 5, 1007, 'دفعة أولى والباقي مديونية', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[8], sub[8], 'subscription', 'cash', 600, 0, null, 1008, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '3 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, null, null, 'expense', 'cash', -250, 0, null, null, 'مصروفات نضافة', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[1], sub[1], 'refund', 'cash', -100, 0, null, 1009, 'استرداد جزئي', shift_open, s_rec, now() - interval '0 days');
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[1], date_trunc('day', now()) + interval '7 hours', date_trunc('day', now()) + interval '9 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[2], date_trunc('day', now()) + interval '8 hours', date_trunc('day', now()) + interval '10 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[3], date_trunc('day', now()) + interval '9 hours', date_trunc('day', now()) + interval '11 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[4], date_trunc('day', now()) + interval '10 hours', date_trunc('day', now()) + interval '12 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[5], date_trunc('day', now()) + interval '11 hours', date_trunc('day', now()) + interval '13 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[6], date_trunc('day', now()) + interval '12 hours', date_trunc('day', now()) + interval '14 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[2], date_trunc('day', now()) - interval '1 day' + interval '9 hours', date_trunc('day', now()) - interval '1 day' + interval '11 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[3], date_trunc('day', now()) - interval '1 day' + interval '10 hours', date_trunc('day', now()) - interval '1 day' + interval '12 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[4], date_trunc('day', now()) - interval '1 day' + interval '11 hours', date_trunc('day', now()) - interval '1 day' + interval '13 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[5], date_trunc('day', now()) - interval '1 day' + interval '12 hours', date_trunc('day', now()) - interval '1 day' + interval '14 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[6], date_trunc('day', now()) - interval '1 day' + interval '13 hours', date_trunc('day', now()) - interval '1 day' + interval '15 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by, exceptional, exception_reason) values (t_id, b1, m[7], date_trunc('day', now()) - interval '1 day' + interval '14 hours', date_trunc('day', now()) - interval '1 day' + interval '16 hours', s_rec, true, 'اشتراك قرب ينتهي وسمح المدير');
  insert into trainers (tenant_id, staff_id, name, phone, commission_rate) values (t_id, s_trainer, 'كريم عادل', '01004445556', 20) returning id into tr1;
  insert into trainers (tenant_id, name, phone, commission_rate) values (t_id, 'ليلى حسن', '01005556667', 15) returning id into tr2;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr1, 'كروس فيت', 'قاعة 1', 'mixed', date_trunc('day', now()) + interval '0 days 7 hours', date_trunc('day', now()) + interval '0 days 8 hours', 20, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr2, 'يوجا', 'قاعة 2', 'women', date_trunc('day', now()) + interval '0 days 10 hours', date_trunc('day', now()) + interval '0 days 11 hours', 15, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr1, 'حديد للمبتدئين', 'قاعة الحديد', 'men', date_trunc('day', now()) + interval '0 days 18 hours', date_trunc('day', now()) + interval '0 days 19 hours', 25, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr2, 'زومبا', 'قاعة 2', 'women', date_trunc('day', now()) + interval '1 days 11 hours', date_trunc('day', now()) + interval '1 days 12 hours', 20, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr1, 'كارديو وفتنس', 'قاعة 1', 'mixed', date_trunc('day', now()) + interval '1 days 17 hours', date_trunc('day', now()) + interval '1 days 18 hours', 20, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr2, 'بيلاتس', 'قاعة 2', 'mixed', date_trunc('day', now()) + interval '1 days 19 hours', date_trunc('day', now()) + interval '1 days 20 hours', 12, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[1], m[1], 'attended');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[1], m[2], 'attended');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[2], m[3], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[2], m[5], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[3], m[6], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[3], m[7], 'waitlist');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[4], m[1], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[4], m[3], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[5], m[4], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[5], m[6], 'cancelled');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[6], m[7], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[6], m[9], 'late_cancel');
  insert into pt_packages (tenant_id, member_id, trainer_id, sessions_total, sessions_used, price_snapshot, ends_on) values (t_id, m[1], tr1, 12, 3, 2400, current_date + 60) returning id into tmp; pt := pt || tmp;
  insert into pt_packages (tenant_id, member_id, trainer_id, sessions_total, sessions_used, price_snapshot, ends_on) values (t_id, m[3], tr2, 8, 2, 1600, current_date + 45) returning id into tmp; pt := pt || tmp;
  insert into pt_packages (tenant_id, member_id, trainer_id, sessions_total, sessions_used, price_snapshot, ends_on) values (t_id, m[6], tr1, 16, 5, 3200, current_date + 90) returning id into tmp; pt := pt || tmp;
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[1], tr1, m[1], date_trunc('day', now()) + interval '-2 days 16 hours', date_trunc('day', now()) + interval '-2 days 17 hours', 'done', 40);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[1], tr1, m[1], date_trunc('day', now()) + interval '1 days 16 hours', date_trunc('day', now()) + interval '1 days 17 hours', 'booked', 40);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[2], tr2, m[3], date_trunc('day', now()) + interval '-1 days 12 hours', date_trunc('day', now()) + interval '-1 days 13 hours', 'done', 30);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[2], tr2, m[3], date_trunc('day', now()) + interval '2 days 12 hours', date_trunc('day', now()) + interval '2 days 13 hours', 'booked', 30);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[3], tr1, m[6], date_trunc('day', now()) + interval '0 days 20 hours', date_trunc('day', now()) + interval '0 days 21 hours', 'booked', 40);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[3], tr1, m[6], date_trunc('day', now()) + interval '-3 days 20 hours', date_trunc('day', now()) + interval '-3 days 21 hours', 'late_cancel', 0);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'واي بروتين 1 كيلو', '622100000001', 1450, 24, 5);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'كرياتين 300 جرام', '622100000002', 650, 18, 5);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'مياه معدنية 600 مل', '622100000003', 15, 120, 24);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'مشروب طاقة', '622100000004', 45, 60, 12);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'جوانتي تمرين', '622100000005', 180, 3, 5);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'حزام رفع أثقال', '622100000006', 350, 9, 3);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, m[1], '[{"name":"مياه معدنية 600 مل","qty":2,"price":15}]'::jsonb, 30, 0, 'cash', shift_open, s_rec);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, m[2], '[{"name":"مشروب طاقة","qty":1,"price":45}]'::jsonb, 45, 0, 'wallet', shift_open, s_rec);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, m[3], '[{"name":"واي بروتين 1 كيلو","qty":1,"price":1450}]'::jsonb, 1400, 50, 'instapay', shift_open, s_rec);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, null, '[{"name":"جوانتي تمرين","qty":1,"price":180}]'::jsonb, 180, 0, 'cash', shift_open, s_rec);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'إسلام نبيل', '01019990001', 'فيسبوك', 'new', null, now() - interval '1 days', now() + interval '1 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'هبة عبد الرحمن', '01019990002', 'انستجرام', 'contacted', null, now() - interval '2 days', now() + interval '2 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'طارق حسام', '01019990003', 'زيارة', 'trial_booked', null, now() - interval '3 days', now() + interval '3 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'دينا وليد', '01019990004', 'واتساب', 'trial_attended', null, now() - interval '4 days', now() + interval '4 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'عمرو سعيد', '01019990005', 'ترشيح عضو', 'subscribed', null, now() - interval '5 days', now() + interval '5 days', m[2]);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'منى أشرف', '01019990006', 'فيسبوك', 'lost', 'السعر عالي', now() - interval '6 days', now() + interval '6 days', null);
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'renewal_reminder', 'تذكير بالتجديد', 'أهلًا {{name}}، اشتراكك في {{gym}} هينتهي يوم {{date}}. جدد من الاستقبال أو واتساب.', 'قبل الانتهاء بـ3 أيام');
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'expired', 'اشتراك منتهي', 'أهلًا {{name}}، اشتراكك انتهى. مستنيينك تجدد وترجع تتمرن معانا.', 'بعد الانتهاء بيوم');
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'welcome', 'ترحيب بعضو جديد', 'أهلًا بيك في {{gym}} يا {{name}}، كود العضوية بتاعك {{code}}.', 'عند الاشتراك');
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'debt_reminder', 'تذكير بمديونية', 'أهلًا {{name}}، فاضل عليك {{amount}} ج.م من اشتراكك، آخر ميعاد {{date}}.', 'قبل الاستحقاق بيوم');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[1], '01010000001', 'renewal_reminder', 'رسالة تجريبية من قالب renewal_reminder', 'sent', now() - interval '0 days');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[8], '01010000008', 'expired', 'رسالة تجريبية من قالب expired', 'sent', now() - interval '1 days');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[2], '01010000002', 'welcome', 'رسالة تجريبية من قالب welcome', 'sent', now() - interval '5 days');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[3], '01010000003', 'debt_reminder', 'رسالة تجريبية من قالب debt_reminder', 'queued', null);
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[7], '01010000007', 'debt_reminder', 'رسالة تجريبية من قالب debt_reminder', 'failed', null);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_owner, 'create_tenant', 'tenants', t_id, '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_rec, 'create_member', 'members', m[1], '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_rec, 'renew_subscription', 'subscriptions', sub[1], '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_rec, 'collect_payment', 'payments', null, '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_mgr, 'exceptional_entry', 'checkins', null, '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_mgr, 'close_shift', 'shifts', shift_closed, '{"sample":true}'::jsonb);
end $$;

-- ================= العميل التجريبي 2: جيم النور (GYM-TEST-2) =================
do $$
declare
  t_id uuid; b1 uuid; b2 uuid;
  s_owner uuid; s_mgr uuid; s_rec uuid; s_trainer uuid;
  m uuid[] := '{}'; p uuid[] := '{}'; sub uuid[] := '{}';
  cls uuid[] := '{}'; pt uuid[] := '{}';
  shift_open uuid; shift_closed uuid; tr1 uuid; tr2 uuid; tmp uuid;
begin
  insert into tenants (name, shop_code, phone, whatsapp, settings) values ('جيم النور', 'GYM-TEST-2', '01112345678', '01112345678', '{"currency":"EGP","trial_days":14}'::jsonb) returning id into t_id;
  insert into branches (tenant_id, name, address, whatsapp, hours) values (t_id, 'فرع المعادي', 'شارع 9، المعادي', '01112345678', '{"open":"06:00","close":"23:00","women_hours":"10:00-14:00"}'::jsonb) returning id into b1;
  insert into branches (tenant_id, name, address, whatsapp, hours) values (t_id, 'فرع مدينة 6 أكتوبر', 'الحي الأول، 6 أكتوبر', '01112345679', '{"open":"06:00","close":"23:00","women_hours":"10:00-14:00"}'::jsonb) returning id into b2;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'خالد النور', '01110001112', 'owner', '{"see_money":true,"discount":true,"refund":true,"exceptional_entry":true,"export":true}'::jsonb) returning id into s_owner;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'هشام رفعت', '01110002223', 'manager', '{"see_money":true,"discount":true,"refund":false,"exceptional_entry":true,"export":true}'::jsonb) returning id into s_mgr;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'ريم عبد الله', '01110003334', 'reception', '{"see_money":false,"discount":false,"refund":false,"exceptional_entry":false,"export":false}'::jsonb) returning id into s_rec;
  insert into staff (tenant_id, branch_id, name, phone, role, permissions) values (t_id, b1, 'مصطفى جمال', '01110004445', 'trainer', '{"see_money":false,"discount":false,"refund":false,"exceptional_entry":false,"export":false}'::jsonb) returning id into s_trainer;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-001', 'عبد الرحمن سامي', '01120000001', 'male', date '1995-01-01' + (1 * interval '317 days'), '01120000009', 'ترشيح صديق', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-002', 'آية محمد حسن', '01120000002', 'female', date '1995-01-01' + (2 * interval '317 days'), '01120000009', 'زيارة مباشرة', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-003', 'زياد أحمد فؤاد', '01120000003', 'male', date '1995-01-01' + (3 * interval '317 days'), '01120000009', 'انستجرام', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-004', 'سلمى عمرو خالد', '01120000004', 'female', date '1995-01-01' + (4 * interval '317 days'), '01120000009', 'فيسبوك', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-005', 'بلال محمد رضا', '01120000005', 'male', date '1995-01-01' + (5 * interval '317 days'), '01120000009', 'ترشيح صديق', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-006', 'هاجر مصطفى علي', '01120000006', 'female', date '1995-01-01' + (6 * interval '317 days'), '01120000009', 'زيارة مباشرة', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b1, 'M-007', 'آدم وليد حسن', '01120000007', 'male', date '1995-01-01' + (7 * interval '317 days'), '01120000009', 'انستجرام', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b2, 'M-008', 'رنا خالد السيد', '01120000008', 'female', date '1995-01-01' + (8 * interval '317 days'), '01120000009', 'فيسبوك', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b2, 'M-009', 'فارس هشام محمود', '01120000009', 'male', date '1995-01-01' + (9 * interval '317 days'), '01120000009', 'ترشيح صديق', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into members (tenant_id, branch_id, code, name, phone, gender, birth_date, emergency_phone, source, notes) values (t_id, b2, 'M-010', 'جنى أحمد الشريف', '01120000010', 'female', date '1995-01-01' + (10 * interval '317 days'), '01120000019', 'زيارة مباشرة', 'عضو تجريبي') returning id into tmp; m := m || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, 'شهري', 'duration', 30, null, 600, 100, 7, 1, true) returning id into tmp; p := p || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, '3 شهور', 'duration', 90, null, 1500, 0, 14, 2, true) returning id into tmp; p := p || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, 'سنوي', 'duration', 365, null, 4500, 0, 30, 3, true) returning id into tmp; p := p || tmp;
  insert into plans (tenant_id, name, kind, duration_days, sessions_count, price, join_fee, freeze_days, freeze_times, all_branches) values (t_id, 'باقة 12 حصة', 'sessions', null, 12, 900, 0, 0, 0, true) returning id into tmp; p := p || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[1], p[1], 600, current_date + -27, current_date + 3, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[2], p[2], 1500, current_date + -30, current_date + 60, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[3], p[1], 600, current_date + -10, current_date + 20, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[4], p[3], 4500, current_date + -100, current_date + 265, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[5], p[4], 900, current_date + -15, current_date + 45, 12, 4, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[6], p[1], 600, current_date + -5, current_date + 25, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[7], p[2], 1500, current_date + -80, current_date + 10, null, 0, 'active', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[8], p[1], 600, current_date + -35, current_date + -5, null, 0, 'expired', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[9], p[1], 600, current_date + -60, current_date + -30, null, 0, 'expired', s_rec) returning id into tmp; sub := sub || tmp;
  insert into subscriptions (tenant_id, member_id, plan_id, price_snapshot, starts_on, ends_on, sessions_total, sessions_used, status, created_by) values (t_id, m[10], p[2], 1500, current_date + -40, current_date + 64, null, 0, 'frozen', s_rec) returning id into tmp; sub := sub || tmp;
  insert into freezes (tenant_id, subscription_id, from_date, to_date, reason) values (t_id, sub[10], current_date - 2, current_date + 12, 'سفر');
  insert into shifts (tenant_id, branch_id, staff_id, opened_at, closed_at, expected_cash, counted_cash, note) values (t_id, b1, s_rec, now() - interval '1 day 2 hours', now() - interval '1 day', 2400, 2400, 'وردية امبارح مقفولة') returning id into shift_closed;
  insert into shifts (tenant_id, branch_id, staff_id, opened_at, note) values (t_id, b1, s_rec, date_trunc('day', now()) + interval '8 hours', 'وردية النهاردة مفتوحة') returning id into shift_open;
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[1], sub[1], 'subscription', 'cash', 600, 0, null, 1001, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '1 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[2], sub[2], 'subscription', 'instapay', 1500, 0, null, 1002, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '1 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[3], sub[3], 'subscription', 'wallet', 300, 300, current_date + 7, 1003, 'دفعة أولى والباقي مديونية', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[4], sub[4], 'subscription', 'cash', 4500, 0, null, 1004, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '2 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[5], sub[5], 'subscription', 'instapay', 900, 0, null, 1005, 'تحصيل اشتراك', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[6], sub[6], 'subscription', 'cash', 600, 0, null, 1006, 'تحصيل اشتراك', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[7], sub[7], 'subscription', 'wallet', 1000, 500, current_date + 5, 1007, 'دفعة أولى والباقي مديونية', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[8], sub[8], 'subscription', 'cash', 600, 0, null, 1008, 'تحصيل اشتراك', shift_closed, s_rec, now() - interval '3 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, null, null, 'expense', 'cash', -250, 0, null, null, 'مصروفات نضافة', shift_open, s_rec, now() - interval '0 days');
  insert into payments (tenant_id, branch_id, member_id, subscription_id, kind, method, amount, due_amount, due_date, receipt_no, note, shift_id, created_by, created_at) values (t_id, b1, m[1], sub[1], 'refund', 'cash', -100, 0, null, 1009, 'استرداد جزئي', shift_open, s_rec, now() - interval '0 days');
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[1], date_trunc('day', now()) + interval '7 hours', date_trunc('day', now()) + interval '9 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[2], date_trunc('day', now()) + interval '8 hours', date_trunc('day', now()) + interval '10 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[3], date_trunc('day', now()) + interval '9 hours', date_trunc('day', now()) + interval '11 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[4], date_trunc('day', now()) + interval '10 hours', date_trunc('day', now()) + interval '12 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[5], date_trunc('day', now()) + interval '11 hours', date_trunc('day', now()) + interval '13 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[6], date_trunc('day', now()) + interval '12 hours', date_trunc('day', now()) + interval '14 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[2], date_trunc('day', now()) - interval '1 day' + interval '9 hours', date_trunc('day', now()) - interval '1 day' + interval '11 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[3], date_trunc('day', now()) - interval '1 day' + interval '10 hours', date_trunc('day', now()) - interval '1 day' + interval '12 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[4], date_trunc('day', now()) - interval '1 day' + interval '11 hours', date_trunc('day', now()) - interval '1 day' + interval '13 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[5], date_trunc('day', now()) - interval '1 day' + interval '12 hours', date_trunc('day', now()) - interval '1 day' + interval '14 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by) values (t_id, b1, m[6], date_trunc('day', now()) - interval '1 day' + interval '13 hours', date_trunc('day', now()) - interval '1 day' + interval '15 hours', s_rec);
  insert into checkins (tenant_id, branch_id, member_id, checked_in_at, checked_out_at, created_by, exceptional, exception_reason) values (t_id, b1, m[7], date_trunc('day', now()) - interval '1 day' + interval '14 hours', date_trunc('day', now()) - interval '1 day' + interval '16 hours', s_rec, true, 'اشتراك قرب ينتهي وسمح المدير');
  insert into trainers (tenant_id, staff_id, name, phone, commission_rate) values (t_id, s_trainer, 'مصطفى جمال', '01110004445', 20) returning id into tr1;
  insert into trainers (tenant_id, name, phone, commission_rate) values (t_id, 'نور الدين علي', '01110005556', 15) returning id into tr2;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr1, 'كروس فيت', 'قاعة 1', 'mixed', date_trunc('day', now()) + interval '0 days 7 hours', date_trunc('day', now()) + interval '0 days 8 hours', 20, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr2, 'يوجا', 'قاعة 2', 'women', date_trunc('day', now()) + interval '0 days 10 hours', date_trunc('day', now()) + interval '0 days 11 hours', 15, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr1, 'حديد للمبتدئين', 'قاعة الحديد', 'men', date_trunc('day', now()) + interval '0 days 18 hours', date_trunc('day', now()) + interval '0 days 19 hours', 25, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr2, 'زومبا', 'قاعة 2', 'women', date_trunc('day', now()) + interval '1 days 11 hours', date_trunc('day', now()) + interval '1 days 12 hours', 20, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr1, 'كارديو وفتنس', 'قاعة 1', 'mixed', date_trunc('day', now()) + interval '1 days 17 hours', date_trunc('day', now()) + interval '1 days 18 hours', 20, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into classes (tenant_id, branch_id, trainer_id, name, room, audience, starts_at, ends_at, capacity, recurrence, status) values (t_id, b1, tr2, 'بيلاتس', 'قاعة 2', 'mixed', date_trunc('day', now()) + interval '1 days 19 hours', date_trunc('day', now()) + interval '1 days 20 hours', 12, '{"weekly":true}'::jsonb, 'scheduled') returning id into tmp; cls := cls || tmp;
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[1], m[1], 'attended');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[1], m[2], 'attended');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[2], m[3], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[2], m[5], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[3], m[6], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[3], m[7], 'waitlist');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[4], m[1], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[4], m[3], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[5], m[4], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[5], m[6], 'cancelled');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[6], m[7], 'booked');
  insert into bookings (tenant_id, class_id, member_id, status) values (t_id, cls[6], m[9], 'late_cancel');
  insert into pt_packages (tenant_id, member_id, trainer_id, sessions_total, sessions_used, price_snapshot, ends_on) values (t_id, m[1], tr1, 12, 3, 2400, current_date + 60) returning id into tmp; pt := pt || tmp;
  insert into pt_packages (tenant_id, member_id, trainer_id, sessions_total, sessions_used, price_snapshot, ends_on) values (t_id, m[3], tr2, 8, 2, 1600, current_date + 45) returning id into tmp; pt := pt || tmp;
  insert into pt_packages (tenant_id, member_id, trainer_id, sessions_total, sessions_used, price_snapshot, ends_on) values (t_id, m[6], tr1, 16, 5, 3200, current_date + 90) returning id into tmp; pt := pt || tmp;
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[1], tr1, m[1], date_trunc('day', now()) + interval '-2 days 16 hours', date_trunc('day', now()) + interval '-2 days 17 hours', 'done', 40);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[1], tr1, m[1], date_trunc('day', now()) + interval '1 days 16 hours', date_trunc('day', now()) + interval '1 days 17 hours', 'booked', 40);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[2], tr2, m[3], date_trunc('day', now()) + interval '-1 days 12 hours', date_trunc('day', now()) + interval '-1 days 13 hours', 'done', 30);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[2], tr2, m[3], date_trunc('day', now()) + interval '2 days 12 hours', date_trunc('day', now()) + interval '2 days 13 hours', 'booked', 30);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[3], tr1, m[6], date_trunc('day', now()) + interval '0 days 20 hours', date_trunc('day', now()) + interval '0 days 21 hours', 'booked', 40);
  insert into pt_sessions (tenant_id, package_id, trainer_id, member_id, starts_at, ends_at, status, commission_amount) values (t_id, pt[3], tr1, m[6], date_trunc('day', now()) + interval '-3 days 20 hours', date_trunc('day', now()) + interval '-3 days 21 hours', 'late_cancel', 0);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'واي بروتين 1 كيلو', '622100000001', 1450, 24, 5);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'كرياتين 300 جرام', '622100000002', 650, 18, 5);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'مياه معدنية 600 مل', '622100000003', 15, 120, 24);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'مشروب طاقة', '622100000004', 45, 60, 12);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'جوانتي تمرين', '622100000005', 180, 3, 5);
  insert into products (tenant_id, name, barcode, price, stock, min_stock) values (t_id, 'حزام رفع أثقال', '622100000006', 350, 9, 3);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, m[1], '[{"name":"مياه معدنية 600 مل","qty":2,"price":15}]'::jsonb, 30, 0, 'cash', shift_open, s_rec);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, m[2], '[{"name":"مشروب طاقة","qty":1,"price":45}]'::jsonb, 45, 0, 'wallet', shift_open, s_rec);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, m[3], '[{"name":"واي بروتين 1 كيلو","qty":1,"price":1450}]'::jsonb, 1400, 50, 'instapay', shift_open, s_rec);
  insert into pos_orders (tenant_id, branch_id, member_id, items, total, discount, method, shift_id, created_by) values (t_id, b1, null, '[{"name":"جوانتي تمرين","qty":1,"price":180}]'::jsonb, 180, 0, 'cash', shift_open, s_rec);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'شريف عادل', '01129990001', 'فيسبوك', 'new', null, now() - interval '1 days', now() + interval '1 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'نادية سمير', '01129990002', 'انستجرام', 'contacted', null, now() - interval '2 days', now() + interval '2 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'وليد حسن', '01129990003', 'زيارة', 'trial_booked', null, now() - interval '3 days', now() + interval '3 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'عبير محمد', '01129990004', 'واتساب', 'trial_attended', null, now() - interval '4 days', now() + interval '4 days', null);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'حازم علي', '01129990005', 'ترشيح عضو', 'subscribed', null, now() - interval '5 days', now() + interval '5 days', m[2]);
  insert into leads (tenant_id, name, phone, source, stage, lost_reason, last_contact_at, follow_up_at, member_id) values (t_id, 'إيمان خالد', '01129990006', 'فيسبوك', 'lost', 'السعر عالي', now() - interval '6 days', now() + interval '6 days', null);
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'renewal_reminder', 'تذكير بالتجديد', 'أهلًا {{name}}، اشتراكك في {{gym}} هينتهي يوم {{date}}. جدد من الاستقبال أو واتساب.', 'قبل الانتهاء بـ3 أيام');
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'expired', 'اشتراك منتهي', 'أهلًا {{name}}، اشتراكك انتهى. مستنيينك تجدد وترجع تتمرن معانا.', 'بعد الانتهاء بيوم');
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'welcome', 'ترحيب بعضو جديد', 'أهلًا بيك في {{gym}} يا {{name}}، كود العضوية بتاعك {{code}}.', 'عند الاشتراك');
  insert into whatsapp_templates (tenant_id, key, name, body, timing) values (t_id, 'debt_reminder', 'تذكير بمديونية', 'أهلًا {{name}}، فاضل عليك {{amount}} ج.م من اشتراكك، آخر ميعاد {{date}}.', 'قبل الاستحقاق بيوم');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[1], '01120000001', 'renewal_reminder', 'رسالة تجريبية من قالب renewal_reminder', 'sent', now() - interval '0 days');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[8], '01120000008', 'expired', 'رسالة تجريبية من قالب expired', 'sent', now() - interval '1 days');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[2], '01120000002', 'welcome', 'رسالة تجريبية من قالب welcome', 'sent', now() - interval '5 days');
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[3], '01120000003', 'debt_reminder', 'رسالة تجريبية من قالب debt_reminder', 'queued', null);
  insert into whatsapp_log (tenant_id, member_id, phone, template_key, body, status, sent_at) values (t_id, m[7], '01120000007', 'debt_reminder', 'رسالة تجريبية من قالب debt_reminder', 'failed', null);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_owner, 'create_tenant', 'tenants', t_id, '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_rec, 'create_member', 'members', m[1], '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_rec, 'renew_subscription', 'subscriptions', sub[1], '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_rec, 'collect_payment', 'payments', null, '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_mgr, 'exceptional_entry', 'checkins', null, '{"sample":true}'::jsonb);
  insert into audit_log (tenant_id, staff_id, action, entity, entity_id, details) values (t_id, s_mgr, 'close_shift', 'shifts', shift_closed, '{"sample":true}'::jsonb);
end $$;

commit;

-- ============ التأكد: عدد الصفوف لكل جدول لكل عميل تجريبي ============
select t.shop_code, t.name, x.tbl, x.rows
from tenants t
cross join lateral (
  select 'tenants' as tbl, 1 as rows
  union all select 'branches',           (select count(*) from branches           where tenant_id = t.id)
  union all select 'staff',              (select count(*) from staff              where tenant_id = t.id)
  union all select 'members',            (select count(*) from members            where tenant_id = t.id)
  union all select 'plans',              (select count(*) from plans              where tenant_id = t.id)
  union all select 'subscriptions',      (select count(*) from subscriptions      where tenant_id = t.id)
  union all select 'freezes',            (select count(*) from freezes            where tenant_id = t.id)
  union all select 'payments',           (select count(*) from payments           where tenant_id = t.id)
  union all select 'shifts',             (select count(*) from shifts             where tenant_id = t.id)
  union all select 'checkins',           (select count(*) from checkins           where tenant_id = t.id)
  union all select 'trainers',           (select count(*) from trainers           where tenant_id = t.id)
  union all select 'classes',            (select count(*) from classes            where tenant_id = t.id)
  union all select 'bookings',           (select count(*) from bookings           where tenant_id = t.id)
  union all select 'pt_packages',        (select count(*) from pt_packages        where tenant_id = t.id)
  union all select 'pt_sessions',        (select count(*) from pt_sessions        where tenant_id = t.id)
  union all select 'products',           (select count(*) from products           where tenant_id = t.id)
  union all select 'pos_orders',         (select count(*) from pos_orders         where tenant_id = t.id)
  union all select 'leads',              (select count(*) from leads              where tenant_id = t.id)
  union all select 'whatsapp_templates', (select count(*) from whatsapp_templates where tenant_id = t.id)
  union all select 'whatsapp_log',       (select count(*) from whatsapp_log       where tenant_id = t.id)
  union all select 'audit_log',          (select count(*) from audit_log          where tenant_id = t.id)
) x
where t.shop_code in ('GYM-TEST-1','GYM-TEST-2')
order by t.shop_code, x.tbl;

