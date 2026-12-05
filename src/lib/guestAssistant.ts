import { getPublicCatalogRoomById, roomCatalog } from '../data/roomCatalog'
import { getAvailableRooms, getRooms, areRoomsAvailableForBooking } from '../utils/rooms'
import { calculateBookingTotal, calculateStayNights } from '../utils/bookingHelpers'
import { saveBooking, type Booking, type BookingRoomLine } from '../utils/bookings'
import { isValidEmail, isValidPhone, normalizeEmail } from '../utils/validation'
import {
  getOrCreateBookingDraftClientKey,
  markBookingDraftConverted,
  upsertBookingDraft,
} from './bookingDrafts'
import { cacheBookingConfirmation } from './bookingConfirmationCache'
import { trackBookingRequest } from '../utils/analytics'

export type AssistantRole = 'user' | 'assistant' | 'tool'

export interface AssistantToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** Client-only bookkeeping for the local (no-AI) replier. Never sent to the model. */
export interface AssistantMeta {
  ask?: 'dates' | 'guests' | 'ac' | 'name' | 'phone' | 'email'
  flow?: boolean
  availSig?: string
  summarySig?: string
  kind?: 'reset'
}

export interface AssistantMessage {
  role: AssistantRole
  content: string | null
  tool_calls?: AssistantToolCall[]
  tool_call_id?: string
  meta?: AssistantMeta
}

export class AssistantNotConfiguredError extends Error {}

export type RoomPreference = 'any' | 'ac' | 'non-ac'

export interface ProposedRoom {
  roomType: string
  roomName: string
  bedType: string
  ac: boolean
  adults: number
  children: number
  totalGuests: number
  nightlyTotal: number
}

export interface BookingProposal {
  id: string
  name: string
  phone: string
  email: string
  checkIn: string
  checkOut: string
  nights: number
  rooms: ProposedRoom[]
  total: number
  expectedArrivalTime?: string
  specialRequests?: string
}

const ENDPOINT = '/api/guest-assistant'
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const isAcRoom = (features: string[]) =>
  features.some((feature) => feature === 'AC' || feature === 'Air Conditioning')

const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())

export const requestAssistantReply = async (
  messages: AssistantMessage[]
): Promise<AssistantMessage> => {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
  })
  const data = (await response.json().catch(() => ({}))) as {
    message?: AssistantMessage
    error?: string
  }
  if (response.status === 503) {
    throw new AssistantNotConfiguredError(data.error || 'The assistant is not configured.')
  }
  if (!response.ok || !data.message) {
    throw new Error(data.error || 'The assistant is unavailable right now. Please try again.')
  }
  return data.message
}

interface StayArgs {
  check_in?: unknown
  check_out?: unknown
  adults?: unknown
  children?: unknown
  room_type?: unknown
}

const toCount = (value: unknown, fallback: number) => {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

const parseStay = (args: StayArgs) => {
  const checkIn = String(args.check_in ?? '')
  const checkOut = String(args.check_out ?? '')
  if (!ISO_DATE.test(checkIn) || !ISO_DATE.test(checkOut)) {
    return { error: 'Dates must be YYYY-MM-DD.' } as const
  }
  if (checkIn < todayIso()) return { error: 'Check-in date is in the past.' } as const
  if (checkOut <= checkIn) return { error: 'Check-out must be after check-in.' } as const
  const adults = toCount(args.adults, 1)
  const children = toCount(args.children, 0)
  if (adults < 1) return { error: 'At least one adult is required.' } as const
  const roomType: RoomPreference =
    args.room_type === 'ac' || args.room_type === 'non-ac' ? args.room_type : 'any'
  return { checkIn, checkOut, adults, children, roomType, nights: calculateStayNights(checkIn, checkOut) }
}

interface CandidateRoom {
  id: string
  name: string
  bedType: string
  ac: boolean
  price: number
  includedGuests: number
  capacity: number
}

const loadCandidateRooms = async (checkIn: string, checkOut: string): Promise<CandidateRoom[]> => {
  const stored = getRooms()
  const available = await getAvailableRooms(checkIn, checkOut)
  return available
    .filter((room) => room.id !== 'conference' && getPublicCatalogRoomById(room.id) !== undefined)
    .map((room) => {
      const catalog = roomCatalog.find((entry) => entry.id === room.id)!
      const price = stored.find((entry) => entry.id === room.id)?.price ?? catalog.price
      return {
        id: catalog.id,
        name: catalog.name,
        bedType: catalog.bedType,
        ac: isAcRoom(catalog.features),
        price,
        includedGuests: catalog.includedGuests,
        capacity: catalog.capacity,
      }
    })
    // Most expensive first, like the availability checker's auto-pick.
    .sort((a, b) => b.price - a.price)
}

const matchesPreference = (room: CandidateRoom, preference: RoomPreference) =>
  preference === 'any' || (preference === 'ac' ? room.ac : !room.ac)

export interface RoomSplit {
  id: string
  adults: number
  children: number
}

/**
 * Splits a party across rooms. Each room's included beds are filled first, so extra beds are only
 * used when the party cannot fit otherwise. Every room gets at least one adult. Returns null when
 * the party cannot be placed.
 */
const splitAcrossRooms = (
  rooms: CandidateRoom[],
  adults: number,
  children: number,
  exact: boolean
): RoomSplit[] | null => {
  const total = adults + children
  if (adults < 1 || rooms.length === 0) return null

  /** Places the party in exactly these rooms, or returns null when that is not possible. */
  const place = (chosen: CandidateRoom[]): RoomSplit[] | null => {
    if (chosen.length === 0 || chosen.length > adults) return null

    // Seats per room: included beds first, then extra beds for whatever is left.
    let remaining = total
    const seats = chosen.map((room) => {
      const take = Math.min(room.includedGuests, remaining)
      remaining -= take
      return take
    })
    chosen.forEach((room, i) => {
      const extra = Math.min(room.capacity - seats[i], remaining)
      seats[i] += extra
      remaining -= extra
    })
    if (remaining > 0) return null

    // One adult per room first, then fill the rest with adults, then children.
    let adultsLeft = adults - chosen.length
    let childrenLeft = children
    return chosen.map((room, i) => {
      const free = seats[i] - 1
      const roomAdultsExtra = Math.min(free, adultsLeft)
      adultsLeft -= roomAdultsExtra
      const roomChildren = Math.min(free - roomAdultsExtra, childrenLeft)
      childrenLeft -= roomChildren
      return { id: room.id, adults: 1 + roomAdultsExtra, children: roomChildren }
    })
  }

  if (exact) return place(rooms)

  // Try the fewest rooms that cover the party by included beds first, then by full capacity
  // (extra beds), so a family of 4 can still take one room with an extra bed.
  const ordered = [...rooms].sort((a, b) => b.includedGuests - a.includedGuests)
  const pick = (key: 'includedGuests' | 'capacity') => {
    const chosen: CandidateRoom[] = []
    let seats = 0
    for (const room of ordered) {
      if (seats >= total) break
      chosen.push(room)
      seats += room[key]
    }
    return seats >= total ? chosen : []
  }
  return place(pick('includedGuests')) ?? place(pick('capacity'))
}

const toProposedRooms = (
  split: { id: string; adults: number; children: number }[],
  rooms: CandidateRoom[],
  checkIn: string,
  checkOut: string,
  nights: number
): ProposedRoom[] =>
  split.map((entry) => {
    const room = rooms.find((r) => r.id === entry.id)!
    const line: BookingRoomLine = {
      roomType: room.id,
      roomName: room.name,
      adults: entry.adults,
      children: entry.children,
      totalGuests: entry.adults + entry.children,
    }
    const stayTotal = calculateBookingTotal({
      checkIn,
      checkOut,
      rooms: [line],
      roomType: room.id,
      adults: line.adults,
      children: line.children,
      totalGuests: line.totalGuests,
    })
    return {
      roomType: room.id,
      roomName: room.name,
      bedType: room.bedType,
      ac: room.ac,
      adults: line.adults,
      children: line.children,
      totalGuests: line.totalGuests,
      nightlyTotal: nights > 0 ? Math.round(stayTotal / nights) : stayTotal,
    }
  })

const toBookingLines = (rooms: ProposedRoom[]): BookingRoomLine[] =>
  rooms.map((room) => ({
    roomType: room.roomType,
    roomName: room.roomName,
    adults: room.adults,
    children: room.children,
    totalGuests: room.totalGuests,
  }))

/** Guest-chosen rooms are used exactly; otherwise the fewest rooms that fit the party. */
const allocate = (
  rooms: CandidateRoom[],
  adults: number,
  children: number,
  requestedIds?: string[]
): RoomSplit[] | null => {
  if (requestedIds?.length) {
    const chosen = [...new Set(requestedIds)]
      .map((id) => rooms.find((r) => r.id === id))
      .filter((r): r is CandidateRoom => Boolean(r))
    if (chosen.length !== new Set(requestedIds).size) return null
    return splitAcrossRooms(chosen, adults, children, true)
  }
  return splitAcrossRooms(rooms, adults, children, false)
}

export const checkAvailabilityTool = async (args: StayArgs) => {
  const stay = parseStay(args)
  if ('error' in stay) return { ok: false, error: stay.error }

  const rooms = await loadCandidateRooms(stay.checkIn, stay.checkOut)
  const matching = rooms.filter((room) => matchesPreference(room, stay.roomType))
  const split = allocate(matching, stay.adults, stay.children)
  const suggested = split ? toProposedRooms(split, matching, stay.checkIn, stay.checkOut, stay.nights) : []
  const suggestedNightly = suggested.reduce((sum, room) => sum + room.nightlyTotal, 0)

  return {
    ok: true,
    check_in: stay.checkIn,
    check_out: stay.checkOut,
    nights: stay.nights,
    party: { adults: stay.adults, children: stay.children },
    room_type: stay.roomType,
    available_rooms: rooms.map((room) => ({
      id: room.id,
      name: room.name,
      bed: room.bedType,
      cooling: room.ac ? 'AC' : 'Non-AC',
      nightly_price_bdt: room.price,
      guests_included: room.includedGuests,
      max_guests: room.capacity,
    })),
    suggested_rooms: suggested.map((room) => ({
      id: room.roomType,
      name: room.roomName,
      bed: room.bedType,
      cooling: room.ac ? 'AC' : 'Non-AC',
      adults: room.adults,
      children: room.children,
      nightly_total_bdt: room.nightlyTotal,
    })),
    suggested_nightly_total_bdt: suggestedNightly,
    suggested_stay_total_bdt: suggested.length
      ? calculateBookingTotal({
          checkIn: stay.checkIn,
          checkOut: stay.checkOut,
          rooms: toBookingLines(suggested),
          roomType: suggested[0].roomType,
          adults: stay.adults,
          children: stay.children,
          totalGuests: stay.adults + stay.children,
        })
      : 0,
    note: suggested.length
      ? 'Prices include breakfast for every guest. Extra beds are BDT 1,000 per night (children under 12 are not charged).'
      : rooms.length === 0
        ? 'No rooms are free for these dates.'
        : 'Not enough matching rooms for this party. Suggest other dates or a different AC preference.',
  }
}

interface PrepareArgs extends StayArgs {
  name?: unknown
  phone?: unknown
  email?: unknown
  room_ids?: unknown
  expected_arrival_time?: unknown
  special_requests?: unknown
}

export const prepareBookingTool = async (
  args: PrepareArgs
): Promise<{ result: Record<string, unknown>; proposal?: BookingProposal }> => {
  const stay = parseStay(args)
  if ('error' in stay) return { result: { ok: false, error: stay.error } }

  const name = String(args.name ?? '').trim()
  const phone = String(args.phone ?? '').trim()
  const email = normalizeEmail(String(args.email ?? ''))
  if (name.length < 2) return { result: { ok: false, error: 'Guest name is missing.' } }
  if (!isValidPhone(phone)) return { result: { ok: false, error: 'Phone number looks invalid.' } }
  if (email && !isValidEmail(email)) return { result: { ok: false, error: 'Email looks invalid.' } }

  const requestedIds = Array.isArray(args.room_ids)
    ? args.room_ids.map((id) => String(id)).filter(Boolean)
    : undefined

  const rooms = await loadCandidateRooms(stay.checkIn, stay.checkOut)
  const unavailable = requestedIds?.filter((id) => !rooms.some((room) => room.id === id)) ?? []
  if (unavailable.length > 0) {
    return { result: { ok: false, error: `Not available for these dates: ${unavailable.join(', ')}.` } }
  }
  const pool = requestedIds?.length ? rooms : rooms.filter((room) => matchesPreference(room, stay.roomType))
  const split = allocate(pool, stay.adults, stay.children, requestedIds)
  if (!split) {
    return {
      result: {
        ok: false,
        error: requestedIds?.length
          ? 'Those rooms cannot fit the party (max 5 guests per room, one adult per room).'
          : 'Not enough matching rooms for this party on these dates.',
      },
    }
  }

  const proposedRooms = toProposedRooms(split, rooms, stay.checkIn, stay.checkOut, stay.nights)
  const total = calculateBookingTotal({
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms: toBookingLines(proposedRooms),
    roomType: proposedRooms[0].roomType,
    adults: stay.adults,
    children: stay.children,
    totalGuests: stay.adults + stay.children,
  })

  const proposal: BookingProposal = {
    id: `proposal-${Date.now()}`,
    name,
    phone,
    email,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    nights: stay.nights,
    rooms: proposedRooms,
    total,
    expectedArrivalTime: String(args.expected_arrival_time ?? '').trim() || undefined,
    specialRequests: String(args.special_requests ?? '').trim() || undefined,
  }

  void upsertBookingDraft({
    clientKey: getOrCreateBookingDraftClientKey(),
    name,
    email,
    phone,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms: toBookingLines(proposedRooms),
    expectedArrivalTime: proposal.expectedArrivalTime,
    specialRequests: ['[Chat assistant]', proposal.specialRequests].filter(Boolean).join(' '),
  }).catch(() => {})

  return {
    proposal,
    result: {
      ok: true,
      status: 'awaiting_guest_confirmation',
      message:
        'A summary card with a Confirm booking button is now shown to the guest. Ask them to review it and tap Confirm. Nothing is saved yet.',
      rooms: proposedRooms.map((room) => ({
        id: room.roomType,
        name: room.roomName,
        adults: room.adults,
        children: room.children,
        nightly_total_bdt: room.nightlyTotal,
      })),
      stay_total_bdt: total,
    },
  }
}

export const runAssistantTool = async (
  call: AssistantToolCall
): Promise<{ content: string; proposal?: BookingProposal }> => {
  let args: Record<string, unknown> = {}
  try {
    args = JSON.parse(call.function.arguments || '{}')
  } catch {
    return { content: JSON.stringify({ ok: false, error: 'Invalid tool arguments.' }) }
  }

  try {
    if (call.function.name === 'check_availability') {
      return { content: JSON.stringify(await checkAvailabilityTool(args)) }
    }
    if (call.function.name === 'prepare_booking') {
      const { result, proposal } = await prepareBookingTool(args)
      return { content: JSON.stringify(result), proposal }
    }
    return { content: JSON.stringify({ ok: false, error: 'Unknown tool.' }) }
  } catch (err) {
    console.error('[guestAssistant] tool failed', err)
    return {
      content: JSON.stringify({ ok: false, error: 'Could not check availability right now.' }),
    }
  }
}

export class ProposalUnavailableError extends Error {}

/** Saves the booking through the same path as the booking form. */
export const confirmBookingProposal = async (proposal: BookingProposal): Promise<Booking> => {
  const lines = toBookingLines(proposal.rooms)
  const stillAvailable = await areRoomsAvailableForBooking(
    proposal.checkIn,
    proposal.checkOut,
    lines.map((line) => line.roomType),
    { lines: lines.map(({ roomType, adults, children }) => ({ roomType, adults, children })) }
  )
  if (!stillAvailable) {
    throw new ProposalUnavailableError(
      'One or more of these rooms were just booked. Ask the assistant to check again.'
    )
  }

  const booking = await saveBooking({
    checkIn: proposal.checkIn,
    checkOut: proposal.checkOut,
    rooms: lines,
    name: proposal.name,
    email: proposal.email,
    phone: proposal.phone,
    expectedArrivalTime: proposal.expectedArrivalTime,
    specialRequests: ['[Booked via chat assistant]', proposal.specialRequests].filter(Boolean).join('\n'),
  })

  cacheBookingConfirmation(booking)
  trackBookingRequest({ bookingId: booking.id, value: booking.payment?.amount, rooms: lines.length })
  await markBookingDraftConverted(getOrCreateBookingDraftClientKey())
  return booking
}

export const BOOKING_THANK_YOU_MESSAGE =
  'Thank you for booking with Cherekh Center. We look forward to welcoming you and sharing our signature hospitality. During your stay, be sure to try our local cuisines, which guests frequently praise for serving the best food in Thanchi.'
