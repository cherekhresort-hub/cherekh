import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Booking } from '../../../utils/bookings'
import { computeBookingFinancials, getBookingRooms } from '../../../utils/bookings'
import type { AdminRoom } from '../../hooks/useRoomsData'
import { daysBetween, formatStayRange, toISODate } from '../../utils/date'
import { formatBDT } from '../../utils/format'
import { parseRoomLabel } from '../../utils/roomLabel'
import { BookingStatusBadge } from '../ui/StatusBadge'
import { cn } from '../../utils/cn'

interface RoomBookingTimelineProps {
  bookings: Booking[]
  rooms: AdminRoom[]
  onSelect: (booking: Booking) => void
}

const MOBILE_DAYS = 7
const DESKTOP_DAYS = 14
const MOBILE_MQ = '(max-width: 767px)'

const subscribeMobile = (onChange: () => void) => {
  const mq = window.matchMedia(MOBILE_MQ)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

const getMobileSnapshot = () => window.matchMedia(MOBILE_MQ).matches
const getServerSnapshot = () => false

const useWindowDays = (): number => {
  const isMobile = useSyncExternalStore(subscribeMobile, getMobileSnapshot, getServerSnapshot)
  return isMobile ? MOBILE_DAYS : DESKTOP_DAYS
}

const STATUS_COLORS: Record<Booking['status'], { bg: string; border: string; text: string }> = {
  pending: { bg: '#FEF3C7', border: '#FDE68A', text: '#92400E' },
  confirmed: { bg: '#DCE9DE', border: '#B7D2BD', text: '#1E4D2B' },
  'checked-in': { bg: '#E0F2FE', border: '#BAE6FD', text: '#075985' },
  cancelled: { bg: '#FEE2E2', border: '#FECACA', text: '#991B1B' },
  'checked-out': { bg: '#F1F1ED', border: '#E2E1DA', text: '#4F4A44' },
}

/** Statuses that still hold a room on the board. */
const ACTIVE: ReadonlySet<Booking['status']> = new Set(['pending', 'confirmed', 'checked-in'])

type TimelineBar = {
  key: string
  booking: Booking
  roomId: string
  startCol: number
  span: number
  lane: number
}

const addDays = (iso: string, days: number): string => {
  const date = new Date(`${iso}T12:00:00`)
  date.setDate(date.getDate() + days)
  return toISODate(date)
}

const startOfWeekMonday = (from = new Date()): string => {
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  const weekday = date.getDay()
  const offset = weekday === 0 ? -6 : 1 - weekday
  date.setDate(date.getDate() + offset)
  return toISODate(date)
}

const buildDays = (anchor: string, windowDays: number): string[] =>
  Array.from({ length: windowDays }, (_, index) => addDays(anchor, index))

const assignLanes = (bars: Omit<TimelineBar, 'lane'>[]): TimelineBar[] => {
  const byRoom = new Map<string, Omit<TimelineBar, 'lane'>[]>()
  for (const bar of bars) {
    const list = byRoom.get(bar.roomId) ?? []
    list.push(bar)
    byRoom.set(bar.roomId, list)
  }

  const withLanes: TimelineBar[] = []
  for (const list of byRoom.values()) {
    const sorted = [...list].sort((a, b) => a.startCol - b.startCol || b.span - a.span)
    const laneEnds: number[] = []
    for (const bar of sorted) {
      const end = bar.startCol + bar.span
      let lane = laneEnds.findIndex((occupiedUntil) => occupiedUntil <= bar.startCol)
      if (lane === -1) {
        lane = laneEnds.length
        laneEnds.push(end)
      } else {
        laneEnds[lane] = end
      }
      withLanes.push({ ...bar, lane })
    }
  }
  return withLanes
}

const buildBars = (bookings: Booking[], days: string[]): TimelineBar[] => {
  const windowStart = days[0]
  const windowEndExclusive = addDays(days[days.length - 1], 1)
  const raw: Omit<TimelineBar, 'lane'>[] = []

  for (const booking of bookings) {
    if (!ACTIVE.has(booking.status)) continue
    if (booking.bookingKind === 'food') continue
    if (!booking.checkIn || !booking.checkOut) continue
    if (booking.checkOut <= windowStart || booking.checkIn >= windowEndExclusive) continue

    const clippedStart = booking.checkIn > windowStart ? booking.checkIn : windowStart
    const clippedEnd = booking.checkOut < windowEndExclusive ? booking.checkOut : windowEndExclusive
    const startCol = daysBetween(windowStart, clippedStart)
    const span = daysBetween(clippedStart, clippedEnd)
    if (span <= 0) continue

    for (const line of getBookingRooms(booking)) {
      raw.push({
        key: `${booking.id}-${line.roomType}`,
        booking,
        roomId: line.roomType,
        startCol,
        span,
      })
    }
  }

  return assignLanes(raw)
}

const roomNumberLabel = (room: AdminRoom): string => {
  if (room.isConference || room.id === 'conference') return 'CR'
  return room.roomNumber ?? room.id
}

const formatWindowTitle = (days: string[]): string => {
  if (days.length === 0) return ''
  const start = new Date(`${days[0]}T12:00:00`)
  const end = new Date(`${days[days.length - 1]}T12:00:00`)
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
  if (sameMonth) {
    const monthYear = start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    return `${start.getDate()}–${end.getDate()} ${monthYear}`
  }
  const left = start.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
  const right = end.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
  return `${left} – ${right}`
}

const LANE_HEIGHT = 26
const LANE_GAP = 4
const ROW_PAD_Y = 8
const ROOM_COL_DESKTOP = '7.5rem'
const ROOM_COL_MOBILE = '3.25rem'
type HoverState = {
  key: string
  booking: Booking
  roomId: string
  left: number
  top: number
}

const BookingHoverCard = ({ hover }: { hover: HoverState }) => {
  const booking = hover.booking
  const lines = getBookingRooms(booking)
  const nights = daysBetween(booking.checkIn, booking.checkOut)
  const roomsLabel = lines
    .map((line) => parseRoomLabel(line.roomName).number ?? line.roomName)
    .filter(Boolean)
    .join(', ')
  const fin = booking.paymentHidden ? null : computeBookingFinancials(booking)
  const due = fin && fin.outstanding > 0 ? fin.outstanding : 0

  return createPortal(
    <div
      role="tooltip"
      className="pointer-events-none fixed z-[80] w-64 -translate-x-1/2 rounded-xl border border-stone-200 bg-white p-3 shadow-lg"
      style={{ left: hover.left, top: hover.top }}
    >
      <div className="space-y-2.5 text-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-medium text-forest-800">{booking.name}</p>
            <p className="mt-0.5 text-[11px] text-stone-500">
              {formatStayRange(booking.checkIn, booking.checkOut)}
              {nights > 0 ? ` · ${nights} night${nights === 1 ? '' : 's'}` : ''}
            </p>
          </div>
          <BookingStatusBadge status={booking.status} />
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-cream/70 px-2.5 py-2 text-[11px]">
          <div>
            <p className="text-stone-500">Rooms</p>
            <p className="font-medium text-forest-800">{roomsLabel || '—'}</p>
          </div>
          <div>
            <p className="text-stone-500">Guests</p>
            <p className="font-medium text-forest-800">{booking.totalGuests}</p>
          </div>
          <div className="col-span-2">
            <p className="text-stone-500">Phone</p>
            <p className="font-medium text-forest-800">{booking.phone || '—'}</p>
          </div>
          {fin ? (
            <div className="col-span-2 flex items-center justify-between border-t border-stone-100 pt-1.5">
              <span className="text-stone-500">Total {formatBDT(fin.total)}</span>
              <span className={cn('font-medium', due > 0 ? 'text-amber-800' : 'text-forest-700')}>
                {due > 0 ? `Due ${formatBDT(due)}` : 'Paid'}
              </span>
            </div>
          ) : null}
        </div>

        <p className="text-[10px] text-stone-400">Click to open full details</p>
      </div>
    </div>,
    document.body
  )
}

export const RoomBookingTimeline = ({ bookings, rooms, onSelect }: RoomBookingTimelineProps) => {
  const windowDays = useWindowDays()
  const isMobile = windowDays === MOBILE_DAYS
  const [anchor, setAnchor] = useState(() => startOfWeekMonday())
  const [hover, setHover] = useState<HoverState | null>(null)
  const hoverTimer = useRef<number | null>(null)
  const todayIso = toISODate()

  const clearHoverSoon = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setHover(null), 80)
  }

  const showHover = (bar: TimelineBar, target: HTMLElement) => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
    const rect = target.getBoundingClientRect()
    const cardWidth = 256
    const cardHeight = 190
    const gap = 10
    const left = Math.min(
      Math.max(rect.left + rect.width / 2, cardWidth / 2 + 12),
      window.innerWidth - cardWidth / 2 - 12
    )
    const preferAbove = rect.top > cardHeight + gap + 16
    const rawTop = preferAbove ? rect.top - cardHeight - gap : rect.bottom + gap
    const top = Math.min(Math.max(rawTop, 12), window.innerHeight - cardHeight - 12)
    setHover({
      key: bar.key,
      booking: bar.booking,
      roomId: bar.roomId,
      left,
      top,
    })
  }

  const days = useMemo(() => buildDays(anchor, windowDays), [anchor, windowDays])
  const bars = useMemo(() => buildBars(bookings, days), [bookings, days])

  const barsByRoom = useMemo(() => {
    const map = new Map<string, TimelineBar[]>()
    for (const bar of bars) {
      const list = map.get(bar.roomId) ?? []
      list.push(bar)
      map.set(bar.roomId, list)
    }
    return map
  }, [bars])

  const laneCountByRoom = useMemo(() => {
    const map = new Map<string, number>()
    for (const [roomId, list] of barsByRoom) {
      map.set(roomId, list.reduce((max, bar) => Math.max(max, bar.lane + 1), 1))
    }
    return map
  }, [barsByRoom])

  const goPrev = () => {
    setHover(null)
    setAnchor((value) => addDays(value, -windowDays))
  }
  const goNext = () => {
    setHover(null)
    setAnchor((value) => addDays(value, windowDays))
  }
  const goToday = () => {
    setHover(null)
    setAnchor(startOfWeekMonday())
  }

  const roomCol = isMobile ? ROOM_COL_MOBILE : ROOM_COL_DESKTOP
  const dayMin = isMobile ? '2.1rem' : '2.75rem'
  const rowStyle = {
    display: 'grid',
    gridTemplateColumns: `${roomCol} repeat(${windowDays}, minmax(${dayMin}, 1fr))`,
  } as const

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={goPrev}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-forest-700 text-white hover:bg-forest-800"
            aria-label="Previous period"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-forest-700 text-white hover:bg-forest-800"
            aria-label="Next period"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="ml-1 rounded-lg bg-forest-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-forest-800"
          >
            Today
          </button>
        </div>
        <p className="font-serif text-sm font-medium text-forest-700">{formatWindowTitle(days)}</p>
      </div>

      <div className={cn('rounded-xl border border-stone-100', !isMobile && 'overflow-x-auto')}>
        <div className={cn(!isMobile && 'min-w-[720px]')}>
          <div style={rowStyle} className="border-b border-stone-100">
            <div
              className={cn(
                'sticky left-0 z-20 bg-cream/95 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-stone-500 backdrop-blur',
                isMobile ? 'px-1 text-center' : 'px-3'
              )}
            >
              {isMobile ? '#' : 'Room'}
            </div>
            {days.map((day) => {
              const date = new Date(`${day}T12:00:00`)
              const isToday = day === todayIso
              const weekday = date.toLocaleDateString('en-US', {
                weekday: isMobile ? 'narrow' : 'short',
              })
              return (
                <div
                  key={day}
                  className={cn(
                    'border-l border-stone-100 px-0.5 py-2 text-center sm:px-1',
                    isToday ? 'bg-forest-50' : 'bg-white'
                  )}
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-stone-500">
                    {weekday}
                  </p>
                  <p
                    className={cn(
                      'mt-0.5 text-xs font-semibold tabular-nums',
                      isToday ? 'text-forest-700' : 'text-stone-700'
                    )}
                  >
                    {date.getDate()}
                  </p>
                </div>
              )
            })}
          </div>

          {rooms.map((room) => {
            const roomBars = barsByRoom.get(room.id) ?? []
            const lanes = laneCountByRoom.get(room.id) ?? 1
            const rowHeight = ROW_PAD_Y * 2 + lanes * LANE_HEIGHT + (lanes - 1) * LANE_GAP
            const unavailable = room.available === false || room.status === 'maintenance'

            return (
              <div
                key={room.id}
                style={{ ...rowStyle, minHeight: rowHeight }}
                className="border-b border-stone-100 last:border-b-0"
              >
                <div
                  className={cn(
                    'sticky left-0 z-10 flex items-center bg-white',
                    isMobile ? 'justify-center px-1' : 'gap-2 px-2.5',
                    unavailable && 'bg-red-50/50'
                  )}
                  title={
                    room.isConference
                      ? 'Conference'
                      : `Room ${roomNumberLabel(room)}${room.bedType ? ` · ${room.bedType}` : ''}`
                  }
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-forest-700 font-serif text-[10px] font-semibold text-white">
                    {roomNumberLabel(room)}
                  </span>
                  {!isMobile ? (
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-forest-800">
                        {room.isConference ? 'Conference' : `Room ${roomNumberLabel(room)}`}
                      </p>
                      {!room.isConference && room.bedType ? (
                        <p className="truncate text-[10px] text-stone-500">
                          {room.bedType}
                          {room.isAC ? ' · AC' : ''}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div
                  className="relative"
                  style={{ gridColumn: `2 / span ${windowDays}`, minHeight: rowHeight }}
                >
                  <div
                    className="pointer-events-none absolute inset-0 grid"
                    style={{ gridTemplateColumns: `repeat(${windowDays}, minmax(0, 1fr))` }}
                  >
                    {days.map((day) => (
                      <div
                        key={`${room.id}-${day}`}
                        className={cn(
                          'border-l border-stone-100',
                          day === todayIso && 'bg-forest-50/60',
                          unavailable && 'bg-red-50/20'
                        )}
                      />
                    ))}
                  </div>

                  {roomBars.map((bar) => {
                    const colors = STATUS_COLORS[bar.booking.status]
                    const top = ROW_PAD_Y + bar.lane * (LANE_HEIGHT + LANE_GAP)
                    return (
                      <button
                        key={bar.key}
                        type="button"
                        aria-label={`${bar.booking.name}, ${formatStayRange(bar.booking.checkIn, bar.booking.checkOut)}`}
                        onClick={() => onSelect(bar.booking)}
                        onMouseEnter={(event) => showHover(bar, event.currentTarget)}
                        onMouseLeave={clearHoverSoon}
                        onFocus={(event) => showHover(bar, event.currentTarget)}
                        onBlur={clearHoverSoon}
                        className="absolute z-[1] overflow-hidden rounded-md border px-1.5 text-left transition hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-forest-500"
                        style={{
                          left: `calc(${(bar.startCol / windowDays) * 100}% + 2px)`,
                          width: `calc(${(bar.span / windowDays) * 100}% - 4px)`,
                          top,
                          height: LANE_HEIGHT,
                          backgroundColor: colors.bg,
                          borderColor: colors.border,
                          color: colors.text,
                        }}
                      >
                        <span className="block truncate text-[11px] font-medium leading-[26px]">
                          {bar.booking.name}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {hover ? <BookingHoverCard hover={hover} /> : null}

      <div className="flex flex-wrap items-center gap-3 px-1 text-[11px] text-stone-500">
        {(
          [
            ['pending', 'Pending'],
            ['confirmed', 'Confirmed'],
            ['checked-in', 'Checked in'],
          ] as const
        ).map(([status, label]) => (
          <span key={status} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm border"
              style={{
                backgroundColor: STATUS_COLORS[status].bg,
                borderColor: STATUS_COLORS[status].border,
              }}
            />
            {label}
          </span>
        ))}
        <span className="text-stone-400">Cancelled and checked-out stays are hidden here.</span>
      </div>
    </div>
  )
}
