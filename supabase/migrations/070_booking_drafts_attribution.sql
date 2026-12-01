-- Store first-touch UTM / referrer on abandoned booking drafts.
-- Extends upsert_booking_draft with p_attribution. Safe after 068/069.

alter table public.booking_drafts
  add column if not exists attribution jsonb not null default '{}'::jsonb;

create index if not exists booking_drafts_attribution_gin_idx
  on public.booking_drafts using gin (attribution);

drop function if exists public.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text);
drop function if exists private.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text);

create or replace function private.upsert_booking_draft(
  p_client_key text,
  p_name text,
  p_email text,
  p_phone text,
  p_check_in date default null,
  p_check_out date default null,
  p_rooms jsonb default '[]'::jsonb,
  p_expected_arrival_time text default null,
  p_special_requests text default null,
  p_attribution jsonb default '{}'::jsonb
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
  v_attr jsonb := case
    when p_attribution is null or jsonb_typeof(p_attribution) <> 'object' then '{}'::jsonb
    else p_attribution
  end;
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
      expected_arrival_time, special_requests, status, source, attribution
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
      'website_booking',
      v_attr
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
    special_requests = nullif(trim(coalesce(p_special_requests, '')), ''),
    -- First-touch: keep existing attribution when already set.
    attribution = case
      when coalesce(v_existing.attribution, '{}'::jsonb) = '{}'::jsonb then v_attr
      else v_existing.attribution
    end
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
  p_special_requests text default null,
  p_attribution jsonb default '{}'::jsonb
)
returns jsonb
language sql
security invoker
set search_path = public, private
as $$
  select private.upsert_booking_draft(
    p_client_key, p_name, p_email, p_phone, p_check_in, p_check_out,
    p_rooms, p_expected_arrival_time, p_special_requests, p_attribution
  );
$$;

revoke all on function private.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text, jsonb) from public;
grant execute on function private.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text, jsonb) to anon, authenticated;

revoke all on function public.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text, jsonb) from public;
grant execute on function public.upsert_booking_draft(text, text, text, text, date, date, jsonb, text, text, jsonb) to anon, authenticated;
