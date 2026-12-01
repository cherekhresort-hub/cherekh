-- Abandoned booking drafts: visitors who typed booking details but did not submit.
-- Public upsert via RPC (client_key). Staff read/update/delete. Run after 067.

create table if not exists public.booking_drafts (
  id uuid primary key default gen_random_uuid(),
  client_key text not null,
  name text not null default '',
  email text not null default '',
  phone text not null default '',
  check_in date,
  check_out date,
  rooms jsonb not null default '[]'::jsonb,
  expected_arrival_time text,
  special_requests text,
  status text not null default 'open'
    check (status in ('open', 'contacted', 'converted', 'closed')),
  source text not null default 'website_booking',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_drafts_client_key_unique unique (client_key)
);

create index if not exists booking_drafts_status_updated_idx
  on public.booking_drafts (status, updated_at desc);

create index if not exists booking_drafts_phone_idx
  on public.booking_drafts (phone);

create or replace function public.touch_booking_drafts_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_booking_drafts_updated_at on public.booking_drafts;
create trigger trg_booking_drafts_updated_at
  before update on public.booking_drafts
  for each row execute function public.touch_booking_drafts_updated_at();

alter table public.booking_drafts enable row level security;

drop policy if exists "Staff read booking drafts" on public.booking_drafts;
create policy "Staff read booking drafts"
  on public.booking_drafts for select
  to authenticated
  using (public.current_user_role() in ('admin', 'manager'));

drop policy if exists "Staff update booking drafts" on public.booking_drafts;
create policy "Staff update booking drafts"
  on public.booking_drafts for update
  to authenticated
  using (public.current_user_role() in ('admin', 'manager'))
  with check (public.current_user_role() in ('admin', 'manager'));

drop policy if exists "Admins delete booking drafts" on public.booking_drafts;
create policy "Admins delete booking drafts"
  on public.booking_drafts for delete
  to authenticated
  using (public.current_user_role() = 'admin');

grant select, update on public.booking_drafts to authenticated;
grant delete on public.booking_drafts to authenticated;

-- No direct anon insert; public path is the RPC below.

create or replace function private.upsert_booking_draft(
  p_client_key text,
  p_name text,
  p_email text,
  p_phone text,
  p_check_in date default null,
  p_check_out date default null,
  p_rooms jsonb default '[]'::jsonb,
  p_expected_arrival_time text default null,
  p_special_requests text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := trim(coalesce(p_client_key, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_email text := public.normalize_guest_email(p_email);
  v_name text := trim(coalesce(p_name, ''));
  v_digits text := public.normalize_guest_phone(v_phone);
  v_phone_ok boolean := (v_digits <> '' and char_length(regexp_replace(v_digits, '[^0-9]', '', 'g')) >= 10);
  v_email_ok boolean := (v_email <> '' and v_email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$');
  v_id uuid;
  v_existing public.booking_drafts%rowtype;
  v_recent int;
begin
  if v_key = '' or char_length(v_key) > 80 then
    return jsonb_build_object('ok', false, 'error', 'invalid_client_key');
  end if;

  if not v_phone_ok and not v_email_ok then
    return jsonb_build_object('ok', false, 'error', 'contact_required');
  end if;

  if p_check_in is not null and p_check_out is not null and p_check_out <= p_check_in then
    return jsonb_build_object('ok', false, 'error', 'invalid_dates');
  end if;

  select * into v_existing
  from public.booking_drafts
  where client_key = v_key
  for update;

  if not found then
    select count(*)::int into v_recent
    from public.booking_drafts d
    where d.created_at > now() - interval '1 hour'
      and (
        (v_phone_ok and public.normalize_guest_phone(d.phone) = v_digits)
        or (v_email_ok and public.normalize_guest_email(d.email) = v_email)
      );

    if v_recent >= 8 then
      return jsonb_build_object('ok', false, 'error', 'rate_limit_exceeded');
    end if;

    insert into public.booking_drafts (
      client_key, name, email, phone, check_in, check_out, rooms,
      expected_arrival_time, special_requests, status, source
    )
    values (
      v_key,
      v_name,
      v_email,
      v_phone,
      p_check_in,
      p_check_out,
      coalesce(p_rooms, '[]'::jsonb),
      nullif(trim(coalesce(p_expected_arrival_time, '')), ''),
      nullif(trim(coalesce(p_special_requests, '')), ''),
      'open',
      'website_booking'
    )
    returning id into v_id;

    return jsonb_build_object('ok', true, 'id', v_id, 'status', 'open');
  end if;

  -- Do not reopen converted/closed from the same key; visitor should get a new key.
  if v_existing.status in ('converted', 'closed') then
    return jsonb_build_object('ok', true, 'id', v_existing.id, 'status', v_existing.status, 'skipped', true);
  end if;

  update public.booking_drafts
  set
    name = v_name,
    email = v_email,
    phone = v_phone,
    check_in = p_check_in,
    check_out = p_check_out,
    rooms = coalesce(p_rooms, '[]'::jsonb),
    expected_arrival_time = nullif(trim(coalesce(p_expected_arrival_time, '')), ''),
    special_requests = nullif(trim(coalesce(p_special_requests, '')), '')
  where id = v_existing.id
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_existing.status);
end;
$$;

create or replace function public.upsert_booking_draft(
  p_client_key text,
  p_name text,
  p_email text,
  p_phone text,
  p_check_in date default null,
  p_check_out date default null,
  p_rooms jsonb default '[]'::jsonb,
  p_expected_arrival_time text default null,
  p_special_requests text default null
)
returns jsonb
language sql
security invoker
set search_path = public, private
as $$
  select private.upsert_booking_draft(
    p_client_key, p_name, p_email, p_phone, p_check_in, p_check_out,
    p_rooms, p_expected_arrival_time, p_special_requests
  );
$$;

create or replace function private.mark_booking_draft_converted(p_client_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := trim(coalesce(p_client_key, ''));
  v_count int;
begin
  if v_key = '' then
    return jsonb_build_object('ok', false, 'error', 'invalid_client_key');
  end if;

  update public.booking_drafts
  set status = 'converted'
  where client_key = v_key
    and status in ('open', 'contacted');

  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'updated', v_count);
end;
$$;

create or replace function public.mark_booking_draft_converted(p_client_key text)
returns jsonb
language sql
security invoker
set search_path = public, private
as $$
  select private.mark_booking_draft_converted(p_client_key);
$$;

revoke all on function private.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text) from public;
grant execute on function private.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text) to anon, authenticated;

revoke all on function public.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text) from public;
grant execute on function public.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text) to anon, authenticated;

revoke all on function private.mark_booking_draft_converted(text) from public;
grant execute on function private.mark_booking_draft_converted(text) to anon, authenticated;

revoke all on function public.mark_booking_draft_converted(text) from public;
grant execute on function public.mark_booking_draft_converted(text) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'booking_drafts'
     )
  then
    alter publication supabase_realtime add table public.booking_drafts;
  end if;
end $$;
