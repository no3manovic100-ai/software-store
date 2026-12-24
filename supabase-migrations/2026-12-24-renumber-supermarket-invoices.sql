-- 2026-12-24: إعادة ترقيم فواتير محل supermarket من 1 بالترتيب الزمني
-- بطلب صاحب النظام بدل حذف الفواتير. الفواتير وبنودها ومدفوعاتها زي ما هي،
-- الأرقام بس بتتغير: 9001-9008 -> 1-8، 1001 -> 9، فاتورة النهاردة 1 -> 10.
-- وبعدها أول فاتورة جديدة تكمل من 11: بنمسح بلوكات الأرقام الحالية،
-- وبنعدّل تخصيص البلوك عشان يبدأ من بعد أعلى رقم فاتورة موجود فعلًا
-- (مش من البلوكات بس) فما يحصلش تكرار بعد إعادة الترقيم أو أي حذف بلوكات.

begin;

-- حارس: التنفيذ متوقع على 10 فواتير بالظبط لمحل supermarket
do $guard$
declare n int;
begin
  select count(*) into n from public.sales sa
    join public.stores s on s.id = sa.store_id where s.code = 'supermarket';
  if n <> 10 then
    raise exception 'expected 10 supermarket invoices, found % - renumber aborted', n;
  end if;
end
$guard$;

-- خريطة الترقيم: الأقدم ياخد 1
create temp table _renumber_map on commit drop as
select sa.id, sa.invoice_no as old_no,
       row_number() over (order by sa.created_at, sa.id)::int as new_no,
       sa.created_at
  from public.sales sa
  join public.stores s on s.id = sa.store_id
 where s.code = 'supermarket';

-- مرحلتين عشان قيد التفرد sales_store_invoice_uidx ما يضربش في النص:
-- الأول نزوّد كل الأرقام مليون، وبعدين نحط الرقم الجديد النهائي
update public.sales sa
   set invoice_no = sa.invoice_no + 1000000
  from _renumber_map m
 where sa.id = m.id;

update public.sales sa
   set invoice_no = m.new_no
  from _renumber_map m
 where sa.id = m.id;

-- أي مرجع برقم الفاتورة في أوردرات الدليفري يتعدل معاه (لو العمود موجود)
do $online$
begin
  if exists (select 1 from information_schema.columns
              where table_schema='public' and table_name='online_orders'
                and column_name='invoice_no') then
    update public.online_orders oo
       set invoice_no = m.new_no
      from _renumber_map m, public.stores s
     where s.code = 'supermarket'
       and oo.store_id = s.id
       and oo.invoice_no = m.old_no
       and m.old_no <> m.new_no;
  end if;
end
$online$;

-- بلوكات الأرقام الحالية تتمسح عشان الأجهزة تاخد بلوك جديد يكمل من 11
delete from public.invoice_blocks
 where store_id in (select id from public.stores where code = 'supermarket');

update public.invoice_sequences set next_no = 11
 where store_id in (select id from public.stores where code = 'supermarket');

-- تخصيص البلوك يبدأ من بعد أعلى رقم فاتورة موجود أو أعلى بلوك، أيهما أكبر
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

  select greatest(coalesce(max(block_end), 0),
                  coalesce((select max(invoice_no) from public.sales where store_id = v_store), 0))
    into v_base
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

-- نفس القاعدة لتحويل أوردر الدليفري لفاتورة (جهاز online)
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p
   where p.pronamespace='public'::regnamespace and p.proname='pos_online_order_invoice';
  if d is null then raise exception 'pos_online_order_invoice not found'; end if;
  n := replace(d,
    'select coalesce(max(block_end),0) into v_base from public.invoice_blocks where store_id=v_store;',
    'select greatest(coalesce(max(block_end),0), coalesce((select max(invoice_no) from public.sales where store_id=v_store),0)) into v_base from public.invoice_blocks where store_id=v_store;');
  if n = d then raise exception 'pos_online_order_invoice base anchor missing - patch aborted'; end if;
  execute n;
end
$patch$;

select old_no, new_no, created_at from _renumber_map order by new_no;

commit;
