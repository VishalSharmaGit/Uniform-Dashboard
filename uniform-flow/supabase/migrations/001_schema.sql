-- Uniform Flow: schema, RLS, RPC. Run in Supabase SQL editor (or `supabase db push`).

create table if not exists public.sheet_meta (
  sheet_key  text primary key,            -- report | packing | flow | fms
  headers    jsonb not null default '[]',
  header_row int,
  row_count  int not null default 0,
  hash       text,
  synced_at  timestamptz not null default now()
);

create table if not exists public.sheet_rows (
  sheet_key text not null,
  row_num   int  not null,                -- 1..n sequential
  data      jsonb not null,               -- array of cell values, same order as headers
  primary key (sheet_key, row_num)
);

create table if not exists public.allowed_users   (email  text primary key);
create table if not exists public.allowed_domains (domain text primary key);

create table if not exists public.dispatch_history (
  txn_id       text primary key,
  client_name  text not null,
  quantity     numeric not null,
  created_at   timestamptz not null default now(),
  created_date text not null,
  created_by   text,
  pdf_path     text not null,
  fms_updated  boolean not null default false,
  rows         jsonb not null
);

-- queue of values to paste back into the FMS sheet (processed by the Apps Script sync)
create table if not exists public.fms_writeback (
  id            bigserial primary key,
  txn_id        text not null,
  sheet_row     int  not null,
  code          text not null,
  qty           numeric not null,
  new_remaining numeric not null,
  set_timestamp boolean not null default false,
  created_at    timestamptz not null default now(),
  done_at       timestamptz,
  error         text
);
create index if not exists fms_writeback_pending on public.fms_writeback (id) where done_at is null;

-- ---------- access control ----------
create or replace function public.is_allowed() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    (not exists (select 1 from allowed_users) and not exists (select 1 from allowed_domains))
    or exists (select 1 from allowed_users   where lower(email)  = lower(auth.jwt()->>'email'))
    or exists (select 1 from allowed_domains where lower(domain) = lower(split_part(auth.jwt()->>'email','@',2)))
  );
$$;

alter table sheet_meta       enable row level security;
alter table sheet_rows       enable row level security;
alter table dispatch_history enable row level security;
alter table fms_writeback    enable row level security;
alter table allowed_users    enable row level security;
alter table allowed_domains  enable row level security;

create policy "read meta"    on sheet_meta       for select to authenticated using (public.is_allowed());
create policy "read rows"    on sheet_rows       for select to authenticated using (public.is_allowed() and sheet_key <> 'fms');
create policy "read history" on dispatch_history for select to authenticated using (public.is_allowed());
-- allowed_*, fms_writeback: no policies => only service_role / security definer functions can touch them.

-- ---------- sync (service_role only) ----------
create or replace function public.sync_finish(p_key text, p_headers jsonb, p_header_row int, p_row_count int, p_hash text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from sheet_rows where sheet_key = p_key and row_num > p_row_count;
  insert into sheet_meta(sheet_key, headers, header_row, row_count, hash, synced_at)
  values (p_key, p_headers, p_header_row, p_row_count, p_hash, now())
  on conflict (sheet_key) do update
    set headers = excluded.headers, header_row = excluded.header_row,
        row_count = excluded.row_count, hash = excluded.hash, synced_at = now();
end $$;
revoke all on function public.sync_finish(text,jsonb,int,int,text) from public, anon, authenticated;
grant execute on function public.sync_finish(text,jsonb,int,int,text) to service_role;

-- ---------- helpers ----------
create or replace function public.to_num(t text) returns numeric language sql immutable as $$
  select case when replace(trim(coalesce(t,'')),',','') ~ '^-?\d+(\.\d+)?$'
              then replace(trim(t),',','')::numeric end
$$;

-- ---------- create dispatch (atomic) ----------
-- p = { transactionId, clientName, rows:[{orderNo,poNumber,person,style,category,qty,colour,billAfter}], updateFms, pdfPath }
create or replace function public.create_dispatch(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_txn text := trim(coalesce(p->>'transactionId',''));
  v_client text := coalesce(nullif(trim(p->>'clientName'),''), 'All Clients');
  v_total numeric := 0; v_rec record; v_old dispatch_history;
  v_date text := to_char(now() at time zone 'Asia/Kolkata', 'DD/MM/YYYY HH24:MI:SS');
  v_update boolean := coalesce((p->>'updateFms')::boolean, false);
  v_hit record; v_hits int; v_base numeric; v_avail numeric; v_pending numeric; v_next numeric;
begin
  if not public.is_allowed() then raise exception 'Your account is not allowed to use this app.'; end if;
  if v_txn = '' then raise exception 'Missing transaction ID. Please try again.'; end if;
  if jsonb_typeof(p->'rows') <> 'array' or jsonb_array_length(p->'rows') = 0 then raise exception 'No dispatch rows to save.'; end if;

  perform pg_advisory_xact_lock(hashtext('create_dispatch'));

  select * into v_old from dispatch_history where txn_id = v_txn;
  if found then   -- idempotent retry
    return jsonb_build_object('fileId', v_old.pdf_path, 'pdfPath', v_old.pdf_path, 'clientName', v_old.client_name,
      'total', v_old.quantity, 'createdDate', v_old.created_date, 'updatedFms', v_old.fms_updated);
  end if;

  for v_rec in select * from jsonb_to_recordset(p->'rows') as x("orderNo" text, qty text) loop
    if public.to_num(v_rec.qty) is null or public.to_num(v_rec.qty) <= 0 then
      raise exception 'Quantity must be a valid number greater than zero.'; end if;
    v_total := v_total + public.to_num(v_rec.qty);
  end loop;

  if v_update then
    for v_rec in
      select trim("orderNo") as code, sum(public.to_num(qty)) as qty
      from jsonb_to_recordset(p->'rows') as x("orderNo" text, qty text) group by 1
    loop
      if v_rec.code = '' then raise exception 'A dispatch row has a blank UN Code / Order No. Nothing was updated.'; end if;

      select count(*) into v_hits from sheet_rows
        where sheet_key='fms' and lower(trim(data->>1)) = lower(v_rec.code);
      if v_hits <> 1 then
        raise exception '%', case when v_hits = 0 then 'UN Code '||v_rec.code||' was not found in FMS.'
                                  else 'UN Code '||v_rec.code||' appears more than once in FMS.' end;
      end if;
      -- data = [sheetRow, code, original, remaining, timestampFlag]
      select (data->>0)::int as srow, public.to_num(data->>2) as orig, public.to_num(data->>3) as rem, coalesce(data->>4,'') as ts
        into v_hit from sheet_rows where sheet_key='fms' and lower(trim(data->>1)) = lower(v_rec.code);

      if v_hit.rem is null or (v_hit.rem = 0 and v_hit.ts = '') then v_base := v_hit.orig; else v_base := v_hit.rem; end if;
      if v_base is null or v_base < 0 then raise exception 'Invalid FMS quantity for %.', v_rec.code; end if;

      select coalesce(sum(qty),0) into v_pending from fms_writeback
        where done_at is null and lower(code) = lower(v_rec.code);
      v_avail := v_base - v_pending;
      if v_rec.qty > v_avail then
        raise exception 'Insufficient remaining quantity for %. Available: %; dispatched: %. Nothing was updated.', v_rec.code, v_avail, v_rec.qty;
      end if;
      v_next := v_avail - v_rec.qty;
      insert into fms_writeback(txn_id, sheet_row, code, qty, new_remaining, set_timestamp)
      values (v_txn, v_hit.srow, v_rec.code, v_rec.qty, v_next, v_next = 0);
    end loop;
  end if;

  insert into dispatch_history(txn_id, client_name, quantity, created_date, created_by, pdf_path, fms_updated, rows)
  values (v_txn, v_client, v_total, v_date, auth.jwt()->>'email', p->>'pdfPath', v_update, p->'rows');

  return jsonb_build_object('fileId', p->>'pdfPath', 'pdfPath', p->>'pdfPath', 'clientName', v_client,
    'total', v_total, 'createdDate', v_date, 'updatedFms', v_update);
end $$;
revoke all on function public.create_dispatch(jsonb) from public, anon;
grant execute on function public.create_dispatch(jsonb) to authenticated;

-- ---------- storage for PDFs ----------
insert into storage.buckets (id, name, public) values ('dispatch-pdfs','dispatch-pdfs', false) on conflict do nothing;
create policy "pdf read"   on storage.objects for select to authenticated using (bucket_id='dispatch-pdfs' and public.is_allowed());
create policy "pdf upload" on storage.objects for insert to authenticated with check (bucket_id='dispatch-pdfs' and public.is_allowed());
create policy "pdf delete" on storage.objects for delete to authenticated using (bucket_id='dispatch-pdfs' and public.is_allowed());

-- ---------- realtime ----------
alter publication supabase_realtime add table public.sheet_meta;
