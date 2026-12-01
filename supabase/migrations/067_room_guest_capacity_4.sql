-- Guest occupancy: every guest room holds up to 4 people (with extra beds).
-- room_type_capacity is used by booking_inventory_available for adults+children limits.
-- Keep in sync with src/data/roomCatalog.ts (ROOM_MAX_CAPACITY / getGuestPolicy).

create or replace function public.room_type_capacity(p_room_type text)
returns int
language sql
immutable
set search_path = public
as $$
  select case p_room_type
    when '102' then 4
    when '103' then 4
    when '104' then 4
    when '105' then 4
    when '201' then 4
    when '202' then 4
    when '203' then 4
    when '204' then 4
    when '205' then 4
    when '206' then 4
    when 'conference' then 100
    else 0
  end;
$$;
