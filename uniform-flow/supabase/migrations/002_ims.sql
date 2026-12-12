-- Uniform IMS (moved from Apps Script / Sheet1 into Supabase). Run after 001_schema.sql.

create table if not exists public.ims_items (
  row_id            text primary key default ((extract(epoch from clock_timestamp()) * 1000)::bigint)::text,
  client_name       text not null default '-',
  style_code        text not null,
  category          text not null default '-',
  sub_category      text not null default '-',
  quantity          numeric not null default 0,
  color             text not null default '-',
  fabric            text not null default '-',
  sizes             text not null default '-',
  which_box         text not null default '-',
  floor             text not null default '-',
  available_balance numeric not null default 0 check (available_balance >= 0),
  image_url         text not null default '-',
  created_at        timestamptz not null default now(),
  created_by        text
);
create index if not exists ims_items_created on public.ims_items (created_at desc);

-- dropdown lists (clients, styles, categories, subCategories, colors)
create table if not exists public.ims_master (
  kind  text not null,
  value text not null,
  primary key (kind, value)
);

alter table public.ims_items  enable row level security;
alter table public.ims_master enable row level security;
create policy "ims read items"  on public.ims_items  for select to authenticated using (public.is_allowed());
create policy "ims read master" on public.ims_master for select to authenticated using (public.is_allowed());
-- all writes go through the functions below

create or replace function public.ims_add_style(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_qty numeric; v_id text;
  f text := '-';
begin
  if not public.is_allowed() then raise exception 'Your account is not allowed to use this app.'; end if;
  if coalesce(trim(p->>'styleCode'),'') = '' then return jsonb_build_object('success', false, 'message', 'Please select a Style Code.'); end if;
  v_qty := public.to_num(p->>'quantity');
  if v_qty is null or v_qty <= 0 then return jsonb_build_object('success', false, 'message', 'Quantity must be greater than 0.'); end if;
  insert into ims_items(client_name, style_code, category, sub_category, quantity, color, fabric, sizes, which_box, floor, available_balance, image_url, created_by)
  values (coalesce(nullif(trim(p->>'clientName'),''),f), trim(p->>'styleCode'), coalesce(nullif(trim(p->>'category'),''),f),
          coalesce(nullif(trim(p->>'subCategory'),''),f), v_qty, coalesce(nullif(trim(p->>'color'),''),f), coalesce(nullif(trim(p->>'fabric'),''),f),
          coalesce(nullif(trim(p->>'sizes'),''),f), coalesce(nullif(trim(p->>'whichBox'),''),f), coalesce(nullif(trim(p->>'floor'),''),f),
          v_qty, coalesce(nullif(trim(p->>'imageUrl'),''),f), auth.jwt()->>'email')
  returning row_id into v_id;
  return jsonb_build_object('success', true, 'message', 'Style added successfully!', 'rowId', v_id);
end $$;

create or replace function public.ims_update_stock(p_row_id text, p_amount numeric, p_type text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur numeric; nb numeric;
begin
  if not public.is_allowed() then raise exception 'Your account is not allowed to use this app.'; end if;
  if p_amount is null or p_amount <= 0 then return jsonb_build_object('success', false, 'message', 'Please enter a valid quantity greater than 0.'); end if;
  select available_balance into cur from ims_items where row_id = p_row_id for update;
  if not found then return jsonb_build_object('success', false, 'message', 'Style not found.'); end if;
  if p_type = 'ADD' then nb := cur + p_amount;
  elsif p_type = 'OUT' then nb := cur - p_amount;
  else return jsonb_build_object('success', false, 'message', 'Invalid stock type.'); end if;
  if nb < 0 then return jsonb_build_object('success', false, 'message', 'Insufficient stock! Cannot go below 0.'); end if;
  update ims_items set available_balance = nb where row_id = p_row_id;
  return jsonb_build_object('success', true, 'message', 'Stock updated successfully!', 'newBalance', nb);
end $$;

-- p = {"clients":[...], "styles":[...], "categories":[...], "subCategories":[...], "colors":[...]}
create or replace function public.ims_import_master(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare k text; n int := 0; c int;
begin
  if not public.is_allowed() then raise exception 'Your account is not allowed to use this app.'; end if;
  for k in select unnest(array['clients','styles','categories','subCategories','colors']) loop
    insert into ims_master(kind, value)
    select k, trim(v) from jsonb_array_elements_text(coalesce(p->k, '[]'::jsonb)) v where trim(v) <> ''
    on conflict do nothing;
    get diagnostics c = row_count; n := n + c;
  end loop;
  return n;
end $$;

create or replace function public.ims_add_master(p_kind text, p_value text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_allowed() then raise exception 'Your account is not allowed to use this app.'; end if;
  if p_kind not in ('clients','styles','categories','subCategories','colors') or coalesce(trim(p_value),'') = '' then return; end if;
  insert into ims_master(kind, value) values (p_kind, trim(p_value)) on conflict do nothing;
end $$;

revoke all on function public.ims_add_style(jsonb), public.ims_update_stock(text,numeric,text),
  public.ims_import_master(jsonb), public.ims_add_master(text,text) from public, anon;
grant execute on function public.ims_add_style(jsonb), public.ims_update_stock(text,numeric,text),
  public.ims_import_master(jsonb), public.ims_add_master(text,text) to authenticated;

-- starter categories (same as the old app); other lists come from the one-time import
insert into public.ims_master(kind, value) values ('categories','WOMEN''S'),('categories','MEN''S'),('categories','ACCESSORIES'),('categories','UNISEX') on conflict do nothing;

-- image storage (public read so thumbnails load; file names are random)
insert into storage.buckets (id, name, public) values ('ims-images','ims-images', true) on conflict do nothing;
create policy "ims img upload" on storage.objects for insert to authenticated with check (bucket_id='ims-images' and public.is_allowed());

alter publication supabase_realtime add table public.ims_items;
