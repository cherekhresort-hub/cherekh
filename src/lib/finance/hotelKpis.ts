import { CONFERENCE_ROOM_ID, getCatalogRoomById, roomCatalog } from '../../data/roomCatalog'
import { computeBookingFinancials, getBookingRooms, type Booking } from '../../utils/bookings'
import { addDays, addMonths, diffDays, type DateRange } from './dates'
import { earnedFor, earnsRevenue, type RevenueBooking } from './revenue'
import type { ExpenseIndex } from './reporting'

const EPS = 0.005

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

const lastDayOfMonth = (iso: string): string => addDays(addMonths(`${iso.slice(0, 7)}-01`, 1), -1)

const isFullMonth = (range: DateRange): boolean =>
  range.from.endsWith('-01') && range.to === lastDayOfMonth(range.from)

/** The period of equal length right before `range` (previous calendar month for whole months). */
export const previousRange = (range: DateRange): DateRange => {
  if (isFullMonth(range)) {
    const from = addMonths(range.from, -1)
    return { from, to: lastDayOfMonth(from) }
  }
  // Month to date (e.g. 1–5 Dec) compares with the same days of the previous month.
  if (range.from.endsWith('-01') && range.from.slice(0, 7) === range.to.slice(0, 7)) {
    return { from: addMonths(range.from, -1), to: addMonths(range.to, -1) }
  }
  const length = diffDays(range.from, range.to) + 1
  const to = addDays(range.from, -1)
  return { from: addDays(to, -(length - 1)), to }
}

/** Same dates one year earlier. */
export const sameRangeLastYear = (range: DateRange): DateRange => {
  if (isFullMonth(range)) {
    const from = addMonths(range.from, -12)
    return { from, to: lastDayOfMonth(from) }
  }
  return { from: addMonths(range.from, -12), to: addMonths(range.to, -12) }
}

/** Concrete range for KPIs; "all time" runs from the first earning day to today. */
export const resolveKpiRange = (
  revenueBookings: RevenueBooking[],
  range: DateRange | null,
  today: string
): DateRange => {
  if (range) return range
  let first = today
  revenueBookings.forEach((b) => {
    if (!earnsRevenue(b)) return
    const day = b.revenueDays[0]
    if (day && day < first) first = day
  })
  return { from: first, to: today }
}

// ---------------------------------------------------------------------------
// Room revenue split per room line
// ---------------------------------------------------------------------------

const avgGuestRoomPrice = roomCatalog.reduce((s, r) => s + r.price, 0) / Math.max(1, roomCatalog.length)

const lineWeight = (roomType: string): number => {
  if (roomType === CONFERENCE_ROOM_ID) return avgGuestRoomPrice
  return getCatalogRoomById(roomType)?.price ?? avgGuestRoomPrice
}

/** Splits a booking's net room rent across its room lines, weighted by list price. */
export const roomRevenueShares = (booking: Booking, roomNet: number): { roomType: string; share: number }[] => {
  const lines = getBookingRooms(booking).filter((l) => l.roomType)
  if (lines.length === 0) return []
  const total = lines.reduce((s, l) => s + lineWeight(l.roomType), 0) || 1
  return lines.map((l) => ({ roomType: l.roomType, share: (roomNet * lineWeight(l.roomType)) / total }))
}

// ---------------------------------------------------------------------------
// Hotel KPIs
// ---------------------------------------------------------------------------

export interface HotelKpis {
  range: DateRange
  days: number
  availableRoomNights: number
  roomNightsSold: number
  /** Room rent earned on guest rooms only (excludes conference hall and extras). */
  roomRevenue: number
  totalRevenue: number
  occupancy: number
  adr: number
  revpar: number
  /** Stays with check-in in the range. */
  arrivals: number
  avgLengthOfStay: number
  avgLeadTimeDays: number
  cancelled: number
  cancellationRate: number
  pendingCount: number
  pendingValue: number
}

export const hotelKpis = (
  bookings: Booking[],
  revenueBookings: RevenueBooking[],
  range: DateRange,
  guestRoomCount: number
): HotelKpis => {
  const days = Math.max(1, diffDays(range.from, range.to) + 1)
  const availableRoomNights = Math.max(1, guestRoomCount) * days
  const inRange = (day: string) => day >= range.from && day <= range.to

  let roomNightsSold = 0
  let roomRevenue = 0
  let totalRevenue = 0
  let arrivals = 0
  let nightsSum = 0
  let leadSum = 0
  let cancelled = 0
  let decided = 0
  let pendingCount = 0
  let pendingValue = 0

  revenueBookings.forEach((rb, i) => {
    const booking = bookings[i]
    const arrivesInRange = inRange(rb.checkIn)

    if (rb.status === 'pending') {
      if (rb.revenueDays.some(inRange)) {
        pendingCount += 1
        pendingValue += rb.total
      }
      return
    }
    if (rb.status === 'cancelled') {
      if (arrivesInRange && rb.guestRooms > 0) {
        cancelled += 1
        decided += 1
      }
      return
    }

    const earned = earnedFor(rb, inRange)
    totalRevenue += earned.total
    roomNightsSold += earned.roomNights
    if (rb.guestRooms > 0 && rb.revenueDays.length > 0) {
      const share = rb.revenueDays.filter(inRange).length / rb.revenueDays.length
      const guestRoomRent = roomRevenueShares(booking, rb.roomNet)
        .filter((s) => s.roomType !== CONFERENCE_ROOM_ID)
        .reduce((s, r) => s + r.share, 0)
      roomRevenue += guestRoomRent * share
    }

    if (arrivesInRange && rb.guestRooms > 0) {
      arrivals += 1
      decided += 1
      nightsSum += Math.max(1, diffDays(rb.checkIn, rb.checkOut))
      leadSum += Math.max(0, diffDays(rb.createdDay, rb.checkIn))
    }
  })

  return {
    range,
    days,
    availableRoomNights,
    roomNightsSold,
    roomRevenue,
    totalRevenue,
    occupancy: roomNightsSold / availableRoomNights,
    adr: roomNightsSold > 0 ? roomRevenue / roomNightsSold : 0,
    revpar: roomRevenue / availableRoomNights,
    arrivals,
    avgLengthOfStay: arrivals > 0 ? nightsSum / arrivals : 0,
    avgLeadTimeDays: arrivals > 0 ? leadSum / arrivals : 0,
    cancelled,
    cancellationRate: decided > 0 ? cancelled / decided : 0,
    pendingCount,
    pendingValue,
  }
}

/** Relative change; `null` when there is no base to compare against. */
export const pctChange = (current: number, previous: number): number | null =>
  Math.abs(previous) < EPS ? null : (current - previous) / Math.abs(previous)

// ---------------------------------------------------------------------------
// Per-room performance
// ---------------------------------------------------------------------------

export interface RoomPerformanceRow {
  roomId: string
  name: string
  ac: boolean
  nights: number
  revenue: number
  occupancy: number
  adr: number
}

export const roomPerformance = (
  bookings: Booking[],
  revenueBookings: RevenueBooking[],
  range: DateRange
): RoomPerformanceRow[] => {
  const days = Math.max(1, diffDays(range.from, range.to) + 1)
  const inRange = (day: string) => day >= range.from && day <= range.to
  const rows = new Map<string, RoomPerformanceRow>(
    roomCatalog.map((room) => [
      room.id,
      {
        roomId: room.id,
        name: room.name,
        ac: room.features.includes('AC'),
        nights: 0,
        revenue: 0,
        occupancy: 0,
        adr: 0,
      },
    ])
  )

  revenueBookings.forEach((rb, i) => {
    if (!earnsRevenue(rb) || rb.revenueDays.length === 0) return
    const nightsInRange = rb.revenueDays.filter(inRange).length
    if (nightsInRange === 0) return
    const share = nightsInRange / rb.revenueDays.length
    roomRevenueShares(bookings[i], rb.roomNet).forEach(({ roomType, share: rent }) => {
      const row = rows.get(roomType)
      if (!row) return
      row.nights += nightsInRange
      row.revenue += rent * share
    })
  })

  return [...rows.values()].map((row) => ({
    ...row,
    occupancy: row.nights / days,
    adr: row.nights > 0 ? row.revenue / row.nights : 0,
  }))
}

// ---------------------------------------------------------------------------
// Booking channel
// ---------------------------------------------------------------------------

export interface ChannelRow {
  key: string
  label: string
  bookings: number
  revenue: number
}

export const channelBreakdown = (
  bookings: Booking[],
  revenueBookings: RevenueBooking[],
  range: DateRange
): ChannelRow[] => {
  const inRange = (day: string) => day >= range.from && day <= range.to
  const rows = new Map<string, ChannelRow>()
  revenueBookings.forEach((rb, i) => {
    if (!earnsRevenue(rb)) return
    const earned = earnedFor(rb, inRange).total
    if (earned <= 0) return
    const by = bookings[i].bookedBy
    const key = !by ? 'unknown' : by.type === 'website' ? 'website' : `staff:${by.email.toLowerCase()}`
    const label = !by ? 'Not recorded' : by.type === 'website' ? 'Website' : `Staff · ${by.name || by.email}`
    const row = rows.get(key) ?? { key, label, bookings: 0, revenue: 0 }
    row.bookings += 1
    row.revenue += earned
    rows.set(key, row)
  })
  return [...rows.values()].sort((a, b) => b.revenue - a.revenue)
}

// ---------------------------------------------------------------------------
// Ageing
// ---------------------------------------------------------------------------

export const AGEING_BUCKETS = ['Not yet due', '0–30 days', '31–60 days', '61–90 days', '90+ days'] as const
export type AgeingBucket = (typeof AGEING_BUCKETS)[number]

const bucketFor = (daysOverdue: number | null): AgeingBucket => {
  if (daysOverdue === null || daysOverdue < 0) return 'Not yet due'
  if (daysOverdue <= 30) return '0–30 days'
  if (daysOverdue <= 60) return '31–60 days'
  if (daysOverdue <= 90) return '61–90 days'
  return '90+ days'
}

export interface AgeingRow {
  bucket: AgeingBucket
  amount: number
  count: number
}

const emptyAgeing = (): Map<AgeingBucket, AgeingRow> =>
  new Map(AGEING_BUCKETS.map((bucket) => [bucket, { bucket, amount: 0, count: 0 }]))

/** Guest balances still owed, aged from check-out (stays not yet ended are "not yet due"). */
export const receivablesAgeing = (bookings: Booking[], today: string): AgeingRow[] => {
  const rows = emptyAgeing()
  bookings.forEach((booking) => {
    if (!earnsRevenue(booking)) return
    const fin = computeBookingFinancials(booking)
    if (fin.outstanding <= EPS) return
    const due = booking.checkOut || booking.checkIn
    const row = rows.get(bucketFor(due && due <= today ? diffDays(due, today) : null))!
    row.amount += fin.outstanding
    row.count += 1
  })
  return [...rows.values()]
}

/** Supplier balances still owed, aged from the due date (or transaction date when no due date). */
export const payablesAgeing = (index: ExpenseIndex, today: string): AgeingRow[] => {
  const rows = emptyAgeing()
  index.forEach((f) => {
    if (!f.recognized || f.outstanding <= EPS) return
    const due = f.expense.dueDate ?? f.expense.txnDate
    const row = rows.get(bucketFor(due <= today ? diffDays(due, today) : null))!
    row.amount += f.outstanding
    row.count += 1
  })
  return [...rows.values()]
}
