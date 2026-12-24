-- 2026-12-24: أرقام الفواتير تسلسل واحد لكل محل من 1 إلى ما لا نهاية،
-- وكل الماكينات تكمل على بعضها. مفيش نطاق ألوف لكل ماكينة ومفيش سقف 1999
-- (السقف القديم كان بيرجع بلوك مقلوب 9001-1999 وبيظهر -7,001 رقم فاتورة).
-- السيرفر يوزع بلوك 100 رقم لكل جهاز من نفس التسلسل عشان الأوفلاين ما يكررش أرقام.
-- إعادة البدء من 1 لمحل supermarket بطلب صاحب النظام مع قبول تكرار أرقام قديمة:
-- حذف صفوف تخصيص البلوكات القديمة بتاعته بس (18 صف وقت التنفيذ)، الفواتير نفسها مش بتتمس،
-- وتصفير invoice_sequences بتاعه، وإلغاء قيد منع تكرار رقم الفاتورة عشان التسلسل
-- لما يوصل لرقم قديم (1001 و9001-9008) ما يرفضش حفظ الفاتورة.

begin;

-- 1) دالة توزيع البلوكات: تسلسل واحد على مستوى المحل، p_force شغال فعلًا
create or replace function public.pos_invoice_block(p_token uuid, p_register_id text, p_device_id text, p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_store uuid; v_user uuid; v_role text; v_reg text; v_dev text;
  v_blk public.invoice_blocks; v_base bigint; v_start bigint; v_bno int;
begin
  perform public.require_perm(p_token, 'sell');
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  v_reg := coalesce(nullif(btrim(coalesce(p_register_id,'')),''), '1');
  v_dev := nullif(btrim(coalesce(p_device_id,'')),'');
  if v_dev is null then
    raise exception 'الجهاز مش معروف – مفيش أرقام جديدة' using errcode='P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_store::text || ':invoice-seq'));

  select * into v_blk
    from public.invoice_blocks
   where store_id = v_store and device_id = v_dev
   order by block_no desc
   limit 1;

  if found and v_blk.next_no <= v_blk.block_end
     and not (coalesce(p_force,false) and (v_blk.block_end - v_blk.next_no + 1) <= 20) then
    return jsonb_build_object('block_no', v_blk.block_no, 'block_start', v_blk.block_start,
                              'block_end', v_blk.block_end, 'next_no', v_blk.next_no);
  end if;

  select coalesce(max(block_end), 0) into v_base
    from public.invoice_blocks
   where store_id = v_store;
  v_start := v_base + 1;

  select coalesce(max(block_no),0) + 1 into v_bno
    from public.invoice_blocks
   where store_id = v_store;

  insert into public.invoice_blocks(store_id, register_id, device_id, block_no, block_start, block_end, next_no)
  values (v_store, v_reg, v_dev, v_bno, v_start, v_start + 99, v_start)
  returning * into v_blk;

  return jsonb_build_object('block_no', v_blk.block_no, 'block_start', v_blk.block_start,
                            'block_end', v_blk.block_end, 'next_no', v_blk.next_no);
end
$function$;

-- 2) pos_sale: التحقق من البلوك على مستوى الجهاز والمحل بس (التسلسل بقى واحد لكل الماكينات)
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p
   where p.pronamespace='public'::regnamespace and p.proname='pos_sale'
     and pg_get_function_identity_arguments(p.oid)='p_token uuid, p_payload jsonb';
  if d is null then raise exception 'pos_sale not found'; end if;
  n := replace(d, 'where store_id=v_store and register_id=v_reg and device_id=v_dev and (v_client_no is null',
                  'where store_id=v_store and device_id=v_dev and (v_client_no is null');
  n := replace(n, 'exists (select 1 from public.invoice_blocks where store_id=v_store and register_id=v_reg and device_id=v_dev)',
                  'exists (select 1 from public.invoice_blocks where store_id=v_store and device_id=v_dev)');
  n := replace(n, 'update public.invoice_blocks set next_no = greatest(next_no, v_client_no + 1) where store_id=v_store and register_id=v_reg and device_id=v_dev and block_no=v_blk.block_no',
                  'update public.invoice_blocks set next_no = greatest(next_no, v_client_no + 1) where store_id=v_store and device_id=v_dev and block_no=v_blk.block_no');
  if n = d or position('register_id=v_reg and device_id=v_dev' in n) > 0 then
    raise exception 'pos_sale anchor missing - patch aborted';
  end if;
  execute n;
end
$patch$;

-- 3) pos_sale_impl: بداية التسلسل 1 بدل 1001
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p
   where p.pronamespace='public'::regnamespace and p.proname='pos_sale_impl'
     and pg_get_function_identity_arguments(p.oid)='p_token uuid, p_payload jsonb';
  if d is null then raise exception 'pos_sale_impl not found'; end if;
  n := replace(d, 'v_client_no := coalesce((p_payload->>''invoice_no'')::int, 1001);',
                  'v_client_no := coalesce((p_payload->>''invoice_no'')::int, 1);');
  n := replace(n, 'insert into public.invoice_sequences(store_id, register_id, next_no) values (v_store, v_reg, 1001)',
                  'insert into public.invoice_sequences(store_id, register_id, next_no) values (v_store, v_reg, 1)');
  if n = d or position(', 1001)' in n) > 0 then
    raise exception 'pos_sale_impl anchor missing - patch aborted';
  end if;
  execute n;
end
$patch$;

-- 4) تحويل أوردر الدليفري لفاتورة: ياخد رقمه من نفس تسلسل البلوكات (جهاز online)
--    بدل invoice_sequences المنفصل عشان ما يكررش رقم جهاز تاني
do $patch$
declare d text; n text; old_chunk text; new_chunk text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p
   where p.pronamespace='public'::regnamespace and p.proname='pos_online_order_invoice';
  if d is null then raise exception 'pos_online_order_invoice not found'; end if;
  old_chunk := '  insert into public.invoice_sequences(store_id, register_id, next_no)' || chr(10) ||
               '  values (v_store, v_reg, 1001)' || chr(10) ||
               '  on conflict (store_id, register_id) do nothing;' || chr(10) || chr(10) ||
               '  update public.invoice_sequences set next_no = next_no + 1' || chr(10) ||
               '   where store_id = v_store and register_id = v_reg' || chr(10) ||
               '  returning next_no - 1 into v_no;';
  new_chunk := '  declare v_blk public.invoice_blocks; v_base bigint; v_bno int;' || chr(10) ||
               '  begin' || chr(10) ||
               '    perform pg_advisory_xact_lock(hashtext(v_store::text || '':invoice-seq''));' || chr(10) ||
               '    select * into v_blk from public.invoice_blocks where store_id=v_store and device_id=''online'' order by block_no desc limit 1;' || chr(10) ||
               '    if not found or v_blk.next_no > v_blk.block_end then' || chr(10) ||
               '      select coalesce(max(block_end),0) into v_base from public.invoice_blocks where store_id=v_store;' || chr(10) ||
               '      select coalesce(max(block_no),0)+1 into v_bno from public.invoice_blocks where store_id=v_store;' || chr(10) ||
               '      insert into public.invoice_blocks(store_id, register_id, device_id, block_no, block_start, block_end, next_no)' || chr(10) ||
               '      values (v_store, v_reg, ''online'', v_bno, v_base+1, v_base+100, v_base+1) returning * into v_blk;' || chr(10) ||
               '    end if;' || chr(10) ||
               '    v_no := v_blk.next_no;' || chr(10) ||
               '    update public.invoice_blocks set next_no = next_no + 1 where store_id=v_store and device_id=''online'' and block_no=v_blk.block_no;' || chr(10) ||
               '  end;';
  n := replace(d, old_chunk, new_chunk);
  if n = d then raise exception 'pos_online_order_invoice anchor missing - patch aborted'; end if;
  execute n;
end
$patch$;

-- 5) إعادة بدء محل supermarket من 1
delete from public.invoice_blocks
 where store_id in (select id from public.stores where code = 'supermarket');

update public.invoice_sequences set next_no = 1
 where store_id in (select id from public.stores where code = 'supermarket');

-- 6) السماح بتكرار أرقام قديمة لما التسلسل يوصلها (بطلب صاحب النظام)
alter table public.sales drop constraint if exists sales_store_id_register_id_invoice_no_key;

commit;

select 'invoice sequence from 1 applied' as result;
