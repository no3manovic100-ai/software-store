-- خريطة الصالة: إحداثيات الترابيزات على السيرفر
alter table public.dining_tables add column if not exists pos_x numeric;
alter table public.dining_tables add column if not exists pos_y numeric;
comment on column public.dining_tables.pos_x is 'Floor-plan x position, percent 0-100 from inline-start';
comment on column public.dining_tables.pos_y is 'Floor-plan y position, percent 0-100 from top';
