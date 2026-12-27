alter table public.promotions add column if not exists targets jsonb not null default '[]'::jsonb;
alter table public.promotions add column if not exists code text;
alter table public.promotions add column if not exists priority int not null default 10;
alter table public.promotions add column if not exists stackable boolean not null default false;
alter table public.promotions add column if not exists weekdays jsonb not null default '[]'::jsonb;
alter table public.promotions add column if not exists min_invoice bigint not null default 0;
alter table public.promotions add column if not exists max_uses int not null default 0;
alter table public.promotions add column if not exists uses_count int not null default 0;
alter table public.promotions add column if not exists gift_product_id uuid;
alter table public.promotions add column if not exists hour_from int;
alter table public.promotions add column if not exists hour_to int;
create or replace function public.pos_promo_list(p_token uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid; v_user uuid; v_role text;
begin select store_id,user_id,role into v_store,v_user,v_role from public.require_session(p_token);
 return coalesce((select jsonb_agg(to_jsonb(p) order by p.priority,p.created_at desc) from public.promotions p where p.store_id=v_store),'[]'::jsonb);
end $$;
create or replace function public.pos_promo_save(p_token uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $$
declare v_store uuid; v_user uuid; v_role text; v_id uuid;
begin select store_id,user_id,role into v_store,v_user,v_role from public.require_session(p_token);
 perform public.require_perm(p_token,'settings');
 v_id:=nullif(p_payload->>'id','')::uuid;
 if coalesce(trim(p_payload->>'name'),'')='' then raise exception 'اكتب اسم العرض'; end if;
 if v_id is null then
  insert into public.promotions(store_id,name,kind,scope,product_id,category,value_bp,value_amount,min_qty_milli,bundle_price,buy_milli,free_milli,starts_at,ends_at,active,created_by,targets,code,priority,stackable,weekdays,min_invoice,max_uses,gift_product_id,hour_from,hour_to)
  values(v_store,trim(p_payload->>'name'),coalesce(p_payload->>'kind','percent'),coalesce(p_payload->>'scope','products'),
   nullif(p_payload->>'product_id','')::uuid,nullif(trim(p_payload->>'category'),''),
   coalesce((p_payload->>'value_bp')::int,0),coalesce((p_payload->>'value_amount')::bigint,0),
   coalesce((p_payload->>'min_qty_milli')::bigint,0),coalesce((p_payload->>'bundle_price')::bigint,0),
   coalesce((p_payload->>'buy_milli')::bigint,0),coalesce((p_payload->>'free_milli')::bigint,0),
   nullif(p_payload->>'starts_at','')::timestamptz,nullif(p_payload->>'ends_at','')::timestamptz,
   coalesce((p_payload->>'active')::boolean,true),v_user,
   coalesce(p_payload->'targets','[]'::jsonb),nullif(trim(p_payload->>'code'),''),
   coalesce((p_payload->>'priority')::int,10),coalesce((p_payload->>'stackable')::boolean,false),
   coalesce(p_payload->'weekdays','[]'::jsonb),coalesce((p_payload->>'min_invoice')::bigint,0),
   coalesce((p_payload->>'max_uses')::int,0),nullif(p_payload->>'gift_product_id','')::uuid,
   nullif(p_payload->>'hour_from','')::int,nullif(p_payload->>'hour_to','')::int) returning id into v_id;
 else
  update public.promotions set name=trim(p_payload->>'name'),kind=coalesce(p_payload->>'kind',kind),scope=coalesce(p_payload->>'scope',scope),
   product_id=nullif(p_payload->>'product_id','')::uuid,category=nullif(trim(p_payload->>'category'),''),
   value_bp=coalesce((p_payload->>'value_bp')::int,0),value_amount=coalesce((p_payload->>'value_amount')::bigint,0),
   min_qty_milli=coalesce((p_payload->>'min_qty_milli')::bigint,0),bundle_price=coalesce((p_payload->>'bundle_price')::bigint,0),
   buy_milli=coalesce((p_payload->>'buy_milli')::bigint,0),free_milli=coalesce((p_payload->>'free_milli')::bigint,0),
   starts_at=nullif(p_payload->>'starts_at','')::timestamptz,ends_at=nullif(p_payload->>'ends_at','')::timestamptz,
   active=coalesce((p_payload->>'active')::boolean,true),targets=coalesce(p_payload->'targets','[]'::jsonb),
   code=nullif(trim(p_payload->>'code'),''),priority=coalesce((p_payload->>'priority')::int,10),
   stackable=coalesce((p_payload->>'stackable')::boolean,false),weekdays=coalesce(p_payload->'weekdays','[]'::jsonb),
   min_invoice=coalesce((p_payload->>'min_invoice')::bigint,0),max_uses=coalesce((p_payload->>'max_uses')::int,0),
   gift_product_id=nullif(p_payload->>'gift_product_id','')::uuid,
   hour_from=nullif(p_payload->>'hour_from','')::int,hour_to=nullif(p_payload->>'hour_to','')::int
  where id=v_id and store_id=v_store;
  if not found then raise exception 'العرض مش موجود'; end if;
 end if;
 return jsonb_build_object('id',v_id);
end $$;
create or replace function public.promo_apply(p_store uuid,p_lines jsonb,p_at timestamptz) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_line jsonb; v_pid uuid; v_cat text; v_milli bigint; v_price bigint; v_gross bigint; v_disc bigint; v_p record;
 v_line_disc bigint; v_names text; v_used boolean; v_total bigint:=0; v_details jsonb:='[]'::jsonb; v_sub bigint:=0;
begin
 if p_lines is null or jsonb_typeof(p_lines)<>'array' then return jsonb_build_object('discount',0,'details','[]'::jsonb); end if;
 select coalesce(sum(round(coalesce((l->>'qty_milli')::bigint,0)*coalesce((l->>'unit_price')::bigint,0)/1000.0)),0) into v_sub from jsonb_array_elements(p_lines) l;
 for v_line in select * from jsonb_array_elements(p_lines) loop
  v_pid:=nullif(v_line->>'product_id','')::uuid; v_milli:=greatest(coalesce((v_line->>'qty_milli')::bigint,0),0);
  v_price:=greatest(coalesce((v_line->>'unit_price')::bigint,0),0); v_gross:=round(v_milli::numeric*v_price/1000);
  v_line_disc:=0; v_names:=null; v_used:=false;
  select category into v_cat from public.products where id=v_pid and store_id=p_store; v_cat:=coalesce(v_cat,'');
  for v_p in select * from public.promotions pr where pr.store_id=p_store and pr.active
    and (pr.starts_at is null or pr.starts_at<=p_at) and (pr.ends_at is null or pr.ends_at>=p_at)
    and (pr.weekdays='[]'::jsonb or pr.weekdays @> to_jsonb(extract(dow from p_at)::int))
    and (pr.max_uses=0 or pr.uses_count<pr.max_uses) and (pr.min_invoice=0 or v_sub>=pr.min_invoice)
    and (pr.kind<>'happy_hour' or pr.hour_from is null or (extract(hour from p_at)>=pr.hour_from and extract(hour from p_at)<pr.hour_to))
    and ((pr.scope='product' and pr.product_id=v_pid) or (pr.scope='products' and pr.targets @> to_jsonb(v_pid::text))
      or (pr.scope='category' and pr.category=v_cat) or (pr.scope='categories' and pr.targets @> to_jsonb(v_cat))
      or pr.scope in ('invoice','all'))
    order by pr.priority, pr.created_at loop
   if not v_p.stackable and v_used then continue; end if;
   v_disc:=0;
   if v_p.kind in ('percent','amount','coupon','happy_hour') then
     v_disc:=case when coalesce(v_p.value_bp,0)>0 then round((v_gross-v_line_disc)*v_p.value_bp/10000.0) else least(coalesce(v_p.value_amount,0),v_gross-v_line_disc) end;
   elsif v_p.kind='qty_discount' and v_milli>=coalesce(v_p.min_qty_milli,0) then
     v_disc:=case when coalesce(v_p.value_bp,0)>0 then round((v_gross-v_line_disc)*v_p.value_bp/10000.0) else least(coalesce(v_p.value_amount,0),v_gross-v_line_disc) end;
   elsif v_p.kind='special_price' and coalesce(v_p.bundle_price,0)>0 then
     v_disc:=greatest(0,v_gross-round(v_milli::numeric*v_p.bundle_price/1000));
   elsif v_p.kind in ('qty_break','bundle') and coalesce(v_p.min_qty_milli,0)>0 and v_milli>=v_p.min_qty_milli then
     v_disc:=v_gross-((v_milli/v_p.min_qty_milli)*coalesce(v_p.bundle_price,0)+round((v_milli%v_p.min_qty_milli)*v_price::numeric/1000));
   elsif v_p.kind='bxgy' and coalesce(v_p.buy_milli,0)>0 and coalesce(v_p.free_milli,0)>0 then
     v_disc:=round(((v_milli/(v_p.buy_milli+v_p.free_milli))*v_p.free_milli)*v_price::numeric/1000);
   elsif v_p.kind='free_gift' and v_p.gift_product_id=v_pid then v_disc:=v_gross;
   end if;
   if v_disc>0 then v_line_disc:=least(v_gross,v_line_disc+v_disc); v_names:=coalesce(v_names||' + ','')||v_p.name; if not v_p.stackable then v_used:=true; end if; end if;
  end loop;
  v_total:=v_total+v_line_disc;
  v_details:=v_details||jsonb_build_object('product_id',v_pid,'discount',v_line_disc,'gross',v_gross,'name',v_names,'promo_id',null);
 end loop;
 return jsonb_build_object('discount',v_total,'details',v_details);
end $$;
grant execute on function public.pos_promo_list(uuid),public.pos_promo_save(uuid,jsonb) to anon,authenticated,service_role;
alter table public.promotions drop constraint if exists promotions_scope_check;
alter table public.promotions drop constraint if exists promotions_kind_check;
