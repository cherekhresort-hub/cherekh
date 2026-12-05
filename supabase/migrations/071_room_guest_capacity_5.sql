-- Guest occupancy: every guest room holds up to 5 people (with extra beds).
-- Extra guests beyond bed occupancy are billed at ৳1,000 each per night.
-- room_type_capacity is used by booking_inventory_available for adults+children limits.
-- Keep in sync with src/data/roomCatalog.ts (ROOM_MAX_CAPACITY / getGuestPolicy).

create or replace function public.room_type_capacity(p_room_type text)
returns int
language sql
immutable
set search_path = public
as $$
  select case p_room_type
    when '102' then 5
    when '103' then 5
    when '104' then 5
    when '105' then 5
    when '201' then 5
    when '202' then 5
    when '203' then 5
    when '204' then 5
    when '205' then 5
    when '206' then 5
    when 'conference' then 100
    else 0
  end;
$$;
