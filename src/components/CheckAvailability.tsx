import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { FaCalendarAlt, FaUsers, FaSearch } from 'react-icons/fa'
import RoomCard from './RoomCard'
import { getAvailableRooms, getRooms, AvailabilityLoadError } from '../utils/rooms'
import {
  roomCatalog,
  publicRoomCatalog,
  getPublicCatalogRoomById,
  MAX_INCLUDED_GUESTS_PER_ROOM,
  EXTRA_GUEST_PRICE,
} from '../data/roomCatalog'

const formatTaka = (amount: number) => `BDT ${amount.toLocaleString('en-US')}`
import { ArrowRight, CalendarDays, ChevronDown, Minus, Plus, Users, X } from 'lucide-react'
import { addDaysToDateString, formatDisplayDate, getTodayDate, toLocalDateString } from '../utils/dates'
import StayDatesPicker from './StayDatesPicker'
import RoomSearchLoader from './RoomSearchLoader'
import {
  BOOKING_PARTY_SPLIT_KEY,
  allocateGuestsToRooms,
  pickRoomIdsForParty,
  type BookingPartySplitHint,
} from '../utils/bookingParty'
import { useRoomSelection } from '../hooks/useRoomSelection'
import { saveSelectedRoomsHint, buildBookingUrl } from '../utils/roomSelection'
import {
  trackBeginBooking,
  trackCheckAvailability,
  trackSelectRoom,
} from '../utils/analytics'
const DEFAULT_GUEST_COUNT = 2
const MAX_GUEST_COUNT = 100
const MIN_SEARCH_DISPLAY_MS = 1200

const getMaxDate = () => {
  const maxDate = new Date()
  maxDate.setFullYear(maxDate.getFullYear() + 1)
  return toLocalDateString(maxDate)
}

type AvailableRoomCard = {
  id: string
  roomNumber: string
  name: string
  image: string
  bedType: string
  features: string[]
  price: number
  listPrice: number
  guests: number
  maxGuests: number
}

type BedFilter = 'all' | 'double' | 'couple'
type AcFilter = 'all' | 'ac' | 'non-ac'
type ResultSort = 'recommended' | 'price-asc' | 'price-desc'

interface CheckAvailabilityProps {
  compact?: boolean
  /** Overlay sits on the homepage hero. Page is the full availability screen. */
  layout?: 'overlay' | 'page'
}

const isAcRoom = (features: string[]) =>
  features.some((feature) => feature === 'AC' || feature === 'Air Conditioning')

const CheckAvailability = ({ compact = false, layout = 'overlay' }: CheckAvailabilityProps) => {
  const isPage = layout === 'page'
  const navigate = useNavigate()
  const { selectedCount, selectedList, toggle, clear, clearAll, selectRooms, setSearchDates, isSelected } =
    useRoomSelection()
  const formInstanceRef = useRef(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : String(Date.now())
  )
  const [checkIn, setCheckIn] = useState('')
  const [checkOut, setCheckOut] = useState('')
  const [guests, setGuests] = useState(String(DEFAULT_GUEST_COUNT))
  const [errors, setErrors] = useState({ checkIn: '', checkOut: '' })
  const [availableRooms, setAvailableRooms] = useState<AvailableRoomCard[]>([])
  const [hasSearched, setHasSearched] = useState(false)
  const [availabilityError, setAvailabilityError] = useState('')
  const [autoSelectedIds, setAutoSelectedIds] = useState<string[]>([])
  const [resultsVersion, setResultsVersion] = useState(0)
  const [searching, setSearching] = useState(false)
  const [bedFilter, setBedFilter] = useState<BedFilter>('all')
  const [acFilter, setAcFilter] = useState<AcFilter>('all')
  const [resultSort, setResultSort] = useState<ResultSort>('recommended')
  const acFilterRef = useRef(acFilter)
  acFilterRef.current = acFilter
  const searchRequestRef = useRef(0)
  const lastSearchRef = useRef({ checkIn: '', checkOut: '', guests: 0 })
  const resultsRef = useRef<HTMLDivElement>(null)
  const scrollToResultsRef = useRef(false)

  const resetForm = useCallback(() => {
    setCheckIn('')
    setCheckOut('')
    setGuests(String(DEFAULT_GUEST_COUNT))
    setErrors({ checkIn: '', checkOut: '' })
    searchRequestRef.current += 1
    setSearching(false)
    setAvailableRooms([])
    setHasSearched(false)
    setAvailabilityError('')
    setAutoSelectedIds([])
    lastSearchRef.current = { checkIn: '', checkOut: '', guests: 0 }
    clearAll()
  }, [clearAll])

  // Fresh defaults on every full load; also recover from bfcache restores that keep old input values.
  useEffect(() => {
    resetForm()

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) resetForm()
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [resetForm])

  const minCheckInDate = getTodayDate()
  const maxDate = getMaxDate()
  const totalRooms = publicRoomCatalog.length
  const normalizedGuests = (() => {
    const parsed = Number(guests)
    if (Number.isNaN(parsed) || parsed < 1) return 1
    return Math.min(MAX_GUEST_COUNT, parsed)
  })()
  const needsMultipleRooms = normalizedGuests > MAX_INCLUDED_GUESTS_PER_ROOM
  const datesValid = Boolean(checkIn && checkOut && checkOut > checkIn)

  const guestAssignments = useMemo(() => {
    if (selectedList.length === 0 || availableRooms.length === 0) return []
    const selectedRooms = availableRooms
      .filter((room) => selectedList.includes(room.id))
      .map((room) => ({ id: room.id, includedGuests: room.guests, capacity: room.maxGuests }))
    return allocateGuestsToRooms(normalizedGuests, 0, selectedRooms)
  }, [availableRooms, normalizedGuests, selectedList])

  // Auto-picked rooms lead the grid; order is fixed per search so cards don't jump on toggle.
  const orderedRooms = useMemo(() => {
    const filtered = availableRooms.filter((room) => {
      if (bedFilter === 'double' && !room.bedType.toLowerCase().includes('double')) return false
      if (bedFilter === 'couple' && !room.bedType.toLowerCase().includes('couple')) return false
      const ac = isAcRoom(room.features)
      if (acFilter === 'ac' && !ac) return false
      if (acFilter === 'non-ac' && ac) return false
      return true
    })
    const list = [...filtered]
    if (!isPage || resultSort === 'recommended') {
      if (autoSelectedIds.length === 0) return list
      const rank = (id: string) => {
        const index = autoSelectedIds.indexOf(id)
        return index === -1 ? Number.POSITIVE_INFINITY : index
      }
      return list.sort((a, b) => rank(a.id) - rank(b.id))
    }
    return list.sort((a, b) =>
      resultSort === 'price-asc' ? a.price - b.price : b.price - a.price
    )
  }, [availableRooms, autoSelectedIds, acFilter, bedFilter, isPage, resultSort])

  const selectedRooms = useMemo(
    () => orderedRooms.filter((room) => selectedList.includes(room.id)),
    [orderedRooms, selectedList]
  )

  const nights = datesValid
    ? Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000)
    : 0
  const stayDateLabel = datesValid
    ? `${formatDisplayDate(checkIn, 'en-GB', { day: 'numeric', month: 'short' })} – ${formatDisplayDate(checkOut, 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
    : ''

  const guestsByRoomId = useMemo(
    () => Object.fromEntries(guestAssignments.map((entry) => [entry.id, entry.guests])),
    [guestAssignments]
  )

  const extraGuestsByRoomId = useMemo(() => {
    const extras: Record<string, number> = {}
    for (const entry of guestAssignments) {
      const room = availableRooms.find((item) => item.id === entry.id)
      const extra = room ? entry.guests - room.guests : 0
      if (extra > 0) extras[entry.id] = extra
    }
    return extras
  }, [guestAssignments, availableRooms])

  const extraGuestTotal = Object.values(extraGuestsByRoomId).reduce((sum, n) => sum + n, 0)
  const extraGuestFeePerNight = extraGuestTotal * EXTRA_GUEST_PRICE
  const selectedNightlyTotal = selectedRooms.reduce((sum, room) => {
    const extraFee = (extraGuestsByRoomId[room.id] ?? 0) * EXTRA_GUEST_PRICE
    return sum + room.price + extraFee
  }, 0)

  // Invalidate results when dates or guests change after a search
  useEffect(() => {
    if (!hasSearched) return
    const last = lastSearchRef.current
    if (
      checkIn !== last.checkIn ||
      checkOut !== last.checkOut ||
      normalizedGuests !== last.guests
    ) {
      searchRequestRef.current += 1
      setSearching(false)
      setHasSearched(false)
      setAvailableRooms([])
      setAutoSelectedIds([])
      clear()
    }
  }, [checkIn, checkOut, normalizedGuests, hasSearched, clear])

  const loadAvailableRooms = useCallback(async () => {
    if (!checkIn || !checkOut || checkOut <= checkIn) {
      setAvailableRooms([])
      return
    }

    const requestId = ++searchRequestRef.current
    const startedAt = Date.now()
    setSearching(true)
    const settle = async () => {
      const remaining = MIN_SEARCH_DISPLAY_MS - (Date.now() - startedAt)
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
      return requestId === searchRequestRef.current
    }

    const storedRooms = getRooms()
    setAvailabilityError('')
    let available: Awaited<ReturnType<typeof getAvailableRooms>>
    try {
      available = (await getAvailableRooms(checkIn, checkOut)).filter(
        (room) => room.id !== 'conference' && getPublicCatalogRoomById(room.id) !== undefined
      )
    } catch (e) {
      if (!(await settle())) return
      setAvailableRooms([])
      if (e instanceof AvailabilityLoadError) {
        setAvailabilityError('Could not check availability right now. Please try again in a moment.')
      }
      setSearching(false)
      setResultsVersion((v) => v + 1)
      return
    }
    if (!(await settle())) return

    const cooling = acFilterRef.current
    const matchesCooling = (features: string[]) => {
      const ac = isAcRoom(features)
      if (cooling === 'ac') return ac
      if (cooling === 'non-ac') return !ac
      return true
    }

    const roomsToShow = available
      .map((room) => {
        const catalog = roomCatalog.find((entry) => entry.id === room.id)!
        const stored = storedRooms.find((entry) => entry.id === room.id)
        return {
          id: catalog.id,
          roomNumber: catalog.roomNumber,
          name: catalog.name,
          image: catalog.images[0],
          bedType: catalog.bedType,
          features: catalog.features,
          price: stored?.price ?? catalog.price,
          listPrice: stored?.listPrice ?? stored?.price ?? catalog.price,
          guests: catalog.includedGuests,
          maxGuests: catalog.capacity,
        }
      })
      // Most expensive first: the party picker fills rooms in list order (stable sort keeps catalog order on ties).
      .sort((a, b) => b.price - a.price)

    setAvailableRooms(roomsToShow)

    const roomsForParty = roomsToShow.filter((room) => matchesCooling(room.features))
    const autoSelected = pickRoomIdsForParty(
      normalizedGuests,
      0,
      roomsForParty.map((room) => ({
        id: room.id,
        includedGuests: room.guests,
        capacity: room.maxGuests,
      }))
    )
    selectRooms(autoSelected)
    setAutoSelectedIds(autoSelected)
    setSearching(false)
    setResultsVersion((v) => v + 1)
    lastSearchRef.current = { checkIn, checkOut, guests: normalizedGuests }
    setSearchDates({ checkIn, checkOut, guests: normalizedGuests })
  }, [checkIn, checkOut, normalizedGuests, selectRooms, setSearchDates])

  useEffect(() => {
    if (hasSearched) {
      void loadAvailableRooms()
    }
  }, [hasSearched, loadAvailableRooms])

  // Changing AC preference keeps the current dates and only re-picks matching rooms.
  useEffect(() => {
    if (!hasSearched || availableRooms.length === 0) return
    const pool = availableRooms.filter((room) => {
      const ac = isAcRoom(room.features)
      if (acFilter === 'ac') return ac
      if (acFilter === 'non-ac') return !ac
      return true
    })
    const autoSelected = pickRoomIdsForParty(
      normalizedGuests,
      0,
      pool.map((room) => ({
        id: room.id,
        includedGuests: room.guests,
        capacity: room.maxGuests,
      }))
    )
    selectRooms(autoSelected)
    setAutoSelectedIds(autoSelected)
  }, [acFilter, availableRooms, hasSearched, normalizedGuests, selectRooms])

  const beginSearch = (nextCheckIn = checkIn, nextCheckOut = checkOut) => {
    if (!nextCheckIn || !nextCheckOut || nextCheckOut <= nextCheckIn) return
    lastSearchRef.current = { checkIn: nextCheckIn, checkOut: nextCheckOut, guests: normalizedGuests }
    scrollToResultsRef.current = true
    setHasSearched(true)
    trackCheckAvailability({
      checkIn: nextCheckIn,
      checkOut: nextCheckOut,
      guests: normalizedGuests,
    })
  }

  const applyStayPreset = (startOffset: number, nightCount: number) => {
    const nextCheckIn = addDaysToDateString(minCheckInDate, startOffset)
    const nextCheckOut = addDaysToDateString(nextCheckIn, nightCount)
    setCheckIn(nextCheckIn)
    setCheckOut(nextCheckOut)
    setErrors({ checkIn: '', checkOut: '' })
    beginSearch(nextCheckIn, nextCheckOut)
  }

  const handleCheckAvailability = (e: React.FormEvent) => {
    e.preventDefault()

    if (!checkIn) {
      setErrors({ checkIn: 'Please select a check-in date', checkOut: '' })
      return
    }
    if (checkIn < minCheckInDate) {
      setErrors({ checkIn: 'Check-in cannot be in the past', checkOut: '' })
      return
    }
    if (!checkOut) {
      setErrors({ checkIn: '', checkOut: 'Please select a check-out date' })
      return
    }
    if (checkOut <= checkIn) {
      setErrors({ checkIn: '', checkOut: 'Check-out must be after check-in' })
      return
    }
    if (!guests.trim()) {
      setGuests('1')
    }

    setErrors({ checkIn: '', checkOut: '' })
    // Record before hasSearched flips, or the invalidation effect treats this search as stale.
    beginSearch()
  }

  useEffect(() => {
    if (!scrollToResultsRef.current || resultsVersion === 0) return
    scrollToResultsRef.current = false
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    resultsRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    })
  }, [resultsVersion])

  const handleBookNow = () => {
    const search = { checkIn, checkOut, guests: normalizedGuests }

    if (selectedList.length > 0) {
      saveSelectedRoomsHint({
        roomIds: selectedList,
        checkIn,
        checkOut,
        adults: normalizedGuests,
        children: 0,
      })
      trackSelectRoom({
        roomCount: selectedList.length,
        roomIds: selectedList.join(','),
      })
      clear()
    } else if (needsMultipleRooms) {
      const hint: BookingPartySplitHint = {
        adults: normalizedGuests,
        children: 0,
        expires: Date.now() + 30 * 60 * 1000,
      }
      sessionStorage.setItem(BOOKING_PARTY_SPLIT_KEY, JSON.stringify(hint))
    } else {
      sessionStorage.removeItem(BOOKING_PARTY_SPLIT_KEY)
    }

    trackBeginBooking({
      source: 'check_availability',
      rooms: selectedList.length || undefined,
      checkIn,
      checkOut,
    })

    navigate(
      buildBookingUrl(
        search,
        selectedList.length > 0 ? { rooms: selectedList.join(',') } : undefined
      )
    )
  }

  return (
    <section
      className={`relative z-30 px-4 sm:px-6 lg:px-8 ${
        isPage
          ? 'pb-28 pt-8 sm:pt-10'
          : compact
            ? '-mt-24 sm:-mt-[4.5rem] pb-6'
            : '-mt-16 sm:-mt-20 pb-8'
      }`}
    >
      <div className={isPage ? 'max-w-6xl mx-auto' : 'max-w-5xl mx-auto'}>
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.15 }}
          className={`bg-cream border border-stone-200/80 shadow-lg ${
            compact ? 'rounded-xl p-4 sm:p-5' : 'rounded-2xl shadow-2xl border-gray-100 p-6 sm:p-8'
          }`}
        >
          <div className={compact ? 'mb-4 text-center' : 'text-center mb-6 sm:mb-8'}>
            <h2
              className={
                compact
                  ? 'text-lg font-serif text-resort-heading'
                  : 'text-2xl sm:text-3xl font-serif text-resort-heading mb-2'
              }
            >
              {isPage ? 'Choose your dates' : 'Check availability'}
            </h2>
            {!compact && (
              <p className="text-sm sm:text-base text-gray-600">
                {isPage
                  ? 'Tap a stay length, then select rooms. Book Now uses the same booking flow as the homepage.'
                  : 'Select your dates to see available rooms and book your stay at Cherekh Center'}
              </p>
            )}
          </div>

          {isPage && (
            <div className="mb-4 flex flex-wrap justify-center gap-2">
              {[
                { label: 'Tonight', start: 0, nights: 1 },
                { label: '2 nights', start: 0, nights: 2 },
                {
                  label: 'This weekend',
                  start: [5, 6].includes(new Date().getDay())
                    ? 0
                    : (5 - new Date().getDay() + 7) % 7,
                  nights: 2,
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyStayPreset(preset.start, preset.nights)}
                  className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:border-resort-cta hover:text-resort-cta"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          <form
            key={formInstanceRef.current}
            onSubmit={handleCheckAvailability}
            autoComplete="off"
          >
            <div
              className={`grid grid-cols-2 lg:grid-cols-5 gap-x-2 gap-y-3 ${
                compact ? 'sm:gap-3' : 'sm:gap-4 lg:gap-5'
              }`}
            >
              <StayDatesPicker
                narrowOnMobile
                checkIn={checkIn}
                checkOut={checkOut}
                onChange={(next) => {
                  setCheckIn(next.checkIn)
                  setCheckOut(next.checkOut)
                  setErrors({ checkIn: '', checkOut: '' })
                }}
                minDate={minCheckInDate}
                maxDate={maxDate}
                errors={errors}
                className={`col-span-2 self-start grid grid-cols-2 gap-2 ${compact ? 'sm:gap-3' : 'sm:gap-4 lg:gap-5'}`}
                labelClassName="flex items-center gap-2 text-sm font-medium text-resort-heading mb-2"
                fieldClassName={compact ? 'p-2.5 text-sm' : 'p-3'}
                labels={{
                  checkIn: (
                    <>
                      <FaCalendarAlt className="hidden sm:block w-4 h-4 text-resort-cta" aria-hidden />
                      Check-in
                    </>
                  ),
                  checkOut: (
                    <>
                      <FaCalendarAlt className="hidden sm:block w-4 h-4 text-resort-cta" aria-hidden />
                      Check-out
                    </>
                  ),
                }}
              />

              <div className="self-start">
                <label
                  htmlFor={isPage ? 'availability-guests' : 'home-guests'}
                  className="flex items-center gap-2 text-sm font-medium text-resort-heading mb-2"
                >
                  <FaUsers className="hidden sm:block w-4 h-4 text-resort-cta" aria-hidden />
                  Guests
                </label>
                {isPage ? (
                  <div className="flex h-[46px] items-center justify-between rounded-lg border border-gray-300 bg-cream px-2">
                    <button
                      type="button"
                      aria-label="Fewer guests"
                      onClick={() => setGuests(String(Math.max(1, normalizedGuests - 1)))}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-resort-heading hover:bg-white"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      id="availability-guests"
                      type="number"
                      min={1}
                      max={MAX_GUEST_COUNT}
                      value={guests}
                      onChange={(e) => {
                        const raw = e.target.value
                        if (raw === '') {
                          setGuests('')
                          return
                        }
                        if (!/^\d+$/.test(raw)) return
                        setGuests(String(Math.max(1, Math.min(MAX_GUEST_COUNT, Number(raw)))))
                      }}
                      className="w-10 bg-transparent text-center text-sm font-medium text-resort-heading focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="More guests"
                      onClick={() =>
                        setGuests(String(Math.min(MAX_GUEST_COUNT, Math.max(1, normalizedGuests) + 1)))
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-resort-heading hover:bg-white"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <input
                    id="home-guests"
                    type="number"
                    min={1}
                    max={MAX_GUEST_COUNT}
                    step={1}
                    inputMode="numeric"
                    value={guests}
                    onChange={(e) => {
                      const raw = e.target.value
                      if (raw === '') {
                        setGuests('')
                        return
                      }
                      if (!/^\d+$/.test(raw)) return
                      const next = Number(raw)
                      setGuests(String(Math.max(1, Math.min(MAX_GUEST_COUNT, next))))
                    }}
                    onBlur={(e) => {
                      const next = Number(e.target.value)
                      if (Number.isNaN(next) || next < 1) {
                        setGuests('1')
                        return
                      }
                      if (next > MAX_GUEST_COUNT) {
                        setGuests(String(MAX_GUEST_COUNT))
                        return
                      }
                      setGuests(String(next))
                    }}
                    className={`w-full border border-gray-300 rounded-lg focus:ring-2 focus:ring-resort-cta focus:border-resort-cta bg-cream ${
                      compact ? 'p-2.5 text-sm' : 'p-3'
                    }`}
                  />
                )}
              </div>

              <div className="self-start">
                <label
                  htmlFor={isPage ? 'availability-cooling' : 'home-cooling'}
                  className="mb-2 flex items-center gap-2 text-sm font-medium text-resort-heading"
                >
                  Room type
                </label>
                <div className="relative">
                  <select
                    id={isPage ? 'availability-cooling' : 'home-cooling'}
                    value={acFilter}
                    onChange={(e) => setAcFilter(e.target.value as AcFilter)}
                    className={`w-full appearance-none rounded-lg border border-gray-300 bg-white pr-8 text-resort-heading focus:border-resort-cta focus:outline-none focus:ring-2 focus:ring-resort-cta ${
                      compact ? 'p-2.5 text-sm' : 'p-3'
                    }`}
                  >
                    <option value="all">Any</option>
                    <option value="ac">AC</option>
                    <option value="non-ac">Non-AC</option>
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
                    aria-hidden
                  />
                </div>
              </div>

              <p className="col-span-2 -mt-1 text-xs text-stone-500 lg:col-span-4">
                All rooms sleep up to 4 · double bed 2 (+extra beds) · couple bed 3 (+1 extra bed) ·
                ৳{EXTRA_GUEST_PRICE.toLocaleString('en-BD')} per extra bed/night
              </p>

              <div className="col-span-2 self-start lg:col-span-1 lg:col-start-5 lg:row-start-1">
                <span
                  className="mb-2 hidden select-none items-center gap-2 text-sm font-medium text-transparent lg:flex"
                  aria-hidden
                >
                  <span className="hidden h-4 w-4 sm:block" />
                  Search
                </span>
                <button
                  type="submit"
                  disabled={!datesValid}
                  className={`flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-resort-cta bg-resort-cta font-medium text-white transition-colors hover:bg-resort-cta/90 focus:outline-none focus:ring-2 focus:ring-resort-cta disabled:cursor-not-allowed disabled:opacity-50 ${
                    compact ? 'p-2.5 text-sm' : 'p-3'
                  }`}
                >
                  <FaSearch className="h-4 w-4 shrink-0" aria-hidden />
                  Check Availability
                </button>
              </div>
            </div>
          </form>

          <p className={`mt-3 text-stone-500 ${compact ? 'text-[11px]' : 'text-center text-xs'}`}>
            Select check-in and check-out first · Check-in 12:00 PM · Check-out 11:00 AM · Breakfast
            included
          </p>
        </motion.div>

        {hasSearched && datesValid && (
          <motion.div
            ref={resultsRef}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="mt-8 sm:mt-10 scroll-mt-32"
          >
            {searching ? (
              <RoomSearchLoader compact={compact} />
            ) : availabilityError ? (
              <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center">
                <p className="text-red-800 font-medium mb-2">Availability unavailable</p>
                <p className="text-sm text-red-700">{availabilityError}</p>
              </div>
            ) : availableRooms.length > 0 ? (
              <>
                {needsMultipleRooms && (
                  <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-center text-sm text-blue-900">
                    <p className="font-medium">
                      {normalizedGuests} guests need more than one room
                    </p>
                    <p className="mt-1 text-blue-800">
                      We fill each room&apos;s bed first (double: 2, couple: 3), then add extra
                      beds at {formatTaka(EXTRA_GUEST_PRICE)}/night up to 4 guests per room.
                      Adjust the selection if you prefer different rooms.
                    </p>
                  </div>
                )}
                {selectedCount > 0 && !needsMultipleRooms && (
                  <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-center text-sm text-emerald-900">
                    <p className="font-medium">
                      {selectedCount} room auto-selected for {normalizedGuests} guest
                      {normalizedGuests === 1 ? '' : 's'}
                    </p>
                    <p className="mt-1 text-emerald-800">
                      Tap another room to change your pick, or continue with{' '}
                      <strong>Book Now</strong>.
                    </p>
                  </div>
                )}
                {selectedCount > 0 && needsMultipleRooms && (
                  <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-center text-sm text-emerald-900">
                    <p className="font-medium">
                      {selectedCount} rooms auto-selected for {normalizedGuests} guests
                    </p>
                    {guestAssignments.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-emerald-800">
                        {guestAssignments.map((entry) => {
                          const room = availableRooms.find((item) => item.id === entry.id)
                          return (
                            <li key={entry.id}>
                              {room?.name ?? `Room ${entry.id}`} - {entry.guests}{' '}
                              {entry.guests === 1 ? 'guest' : 'guests'}
                              {extraGuestsByRoomId[entry.id]
                                ? ` (+${formatTaka(extraGuestsByRoomId[entry.id] * EXTRA_GUEST_PRICE)}/night extra bed)`
                                : ''}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    <p className="mt-2 text-emerald-800">
                      Change any room below before booking if you prefer a different split.
                    </p>
                  </div>
                )}
                {selectedCount === 0 && availableRooms.length > 0 && (
                  <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm text-amber-900">
                    <p className="font-medium">
                      Not enough room capacity for {normalizedGuests} guests on these dates
                    </p>
                    <p className="mt-1 text-amber-800">
                      Try fewer guests, different dates, or{' '}
                      <Link to="/contact" className="font-medium underline hover:text-amber-950">
                        contact us
                      </Link>{' '}
                      for help.
                    </p>
                  </div>
                )}
                <div className="text-center mb-6 sm:mb-8">
                  <h3 className="text-xl sm:text-2xl font-serif text-resort-heading mb-2">
                    Available Rooms
                  </h3>
                  <p className="text-sm text-gray-600">
                    {availableRooms.length} of {totalRooms} rooms available for your selected dates
                    {selectedCount > 0 &&
                      ` · ${selectedCount} selected for ${normalizedGuests} guest${normalizedGuests === 1 ? '' : 's'}`}
                  </p>
                </div>

                {isPage && (
                  <div className="mb-5 flex flex-wrap items-center justify-center gap-2">
                    {(
                      [
                        ['all', 'All beds'],
                        ['double', 'Double'],
                        ['couple', 'Couple'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={bedFilter === value}
                        onClick={() => setBedFilter(value)}
                        className={`rounded-full px-3 py-1 text-xs font-medium ${
                          bedFilter === value
                            ? 'bg-resort-heading text-white'
                            : 'border border-stone-300 bg-white text-stone-700'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                    <select
                      value={resultSort}
                      onChange={(e) => setResultSort(e.target.value as ResultSort)}
                      aria-label="Sort rooms"
                      className="rounded-full border border-stone-300 bg-white px-3 py-1 text-xs text-stone-700"
                    >
                      <option value="recommended">Recommended</option>
                      <option value="price-asc">Price: low to high</option>
                      <option value="price-desc">Price: high to low</option>
                    </select>
                  </div>
                )}

                {orderedRooms.length === 0 ? (
                  <p className="mb-6 text-center text-sm text-stone-600">
                    No rooms match these filters. Choose All rooms to see everything available.
                  </p>
                ) : null}

                <div className={`grid gap-3 sm:gap-4 lg:gap-6 ${isPage ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'}`}>
                  {orderedRooms.map((room) => {
                    const extraFee = (extraGuestsByRoomId[room.id] ?? 0) * EXTRA_GUEST_PRICE
                    return (
                      <RoomCard
                        key={room.id}
                        {...room}
                        price={room.price + extraFee}
                        listPrice={room.listPrice + extraFee}
                        priceSuffix={extraFee > 0 ? 'per night · incl. extra bed' : undefined}
                        type="room"
                        compact={!isPage}
                        selectable
                        selected={isSelected(room.id)}
                        assignedGuests={guestsByRoomId[room.id]}
                        onSelectToggle={toggle}
                      />
                    )
                  })}
                </div>

                {selectedNightlyTotal > 0 && nights > 0 && (
                  <p className="mt-6 text-center text-sm text-stone-600">
                    Selected rooms from {formatTaka(selectedNightlyTotal)}/night
                    {nights > 1 ? ` · about ${formatTaka(selectedNightlyTotal * nights)} for ${nights} nights` : ''}
                    , before taxes or extras at the desk.
                  </p>
                )}

                <div className={`mt-8 rounded-2xl border border-stone-200 bg-white shadow-sm ${isPage ? 'sticky bottom-4 z-20' : ''}`}>
                  <div className="flex flex-col gap-5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-6">
                    <div className="min-w-0">
                      <p className="text-[11px] uppercase tracking-[0.18em] text-stone-500">
                        Your stay
                      </p>
                      <p className="mt-1 font-serif text-lg sm:text-xl text-resort-heading">
                        {selectedCount > 0
                          ? `${selectedCount} ${selectedCount === 1 ? 'room' : 'rooms'} selected`
                          : 'No room selected yet'}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-stone-600">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays className="h-4 w-4 text-resort-cta" aria-hidden />
                          {stayDateLabel} · {nights} {nights === 1 ? 'night' : 'nights'}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="h-4 w-4 text-resort-cta" aria-hidden />
                          {normalizedGuests} {normalizedGuests === 1 ? 'guest' : 'guests'}
                        </span>
                      </div>
                      {selectedRooms.length > 0 ? (
                        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Selected rooms">
                          {selectedRooms.map((room) => (
                            <li
                              key={room.id}
                              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 py-1 pl-3 pr-1 text-xs font-medium text-emerald-900"
                            >
                              {room.name}
                              {guestsByRoomId[room.id] ? (
                                <span className="text-emerald-700/80">
                                  · {guestsByRoomId[room.id]}{' '}
                                  {guestsByRoomId[room.id] === 1 ? 'guest' : 'guests'}
                                  {extraGuestsByRoomId[room.id] ? (
                                    <span className="text-amber-700">
                                      {' '}
                                      (+{formatTaka(extraGuestsByRoomId[room.id] * EXTRA_GUEST_PRICE)})
                                    </span>
                                  ) : null}
                                </span>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => toggle(room.id)}
                                className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-emerald-700 hover:bg-emerald-100 hover:text-emerald-900"
                                aria-label={`Remove ${room.name}`}
                              >
                                <X className="h-3 w-3" aria-hidden />
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-3 text-sm text-stone-500">
                          Tap a room above to add it to your stay.
                        </p>
                      )}
                      {extraGuestFeePerNight > 0 && (
                        <p className="mt-3 text-xs text-amber-800">
                          Extra bed charge: {extraGuestTotal} ×{' '}
                          {formatTaka(EXTRA_GUEST_PRICE)} = {formatTaka(extraGuestFeePerNight)}/night
                          {nights > 1 ? ` (${formatTaka(extraGuestFeePerNight * nights)} for ${nights} nights)` : ''}
                          , added to your room total.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col gap-2 sm:shrink-0 sm:items-end">
                      <button
                        type="button"
                        onClick={handleBookNow}
                        className="group inline-flex w-full items-center justify-center gap-2 rounded-full bg-resort-cta px-7 py-3 font-medium text-white shadow-md transition-colors hover:bg-resort-cta/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-resort-cta focus-visible:ring-offset-2 sm:w-auto"
                      >
                        Book Now
                        <ArrowRight
                          className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                          aria-hidden
                        />
                      </button>
                      {selectedCount > 0 && (
                        <button
                          type="button"
                          onClick={clear}
                          className="text-sm text-stone-500 underline-offset-2 hover:text-stone-800 hover:underline"
                        >
                          Clear selection
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center">
                <p className="text-amber-800 font-medium mb-2">No rooms available</p>
                <p className="text-sm text-amber-700">
                  {needsMultipleRooms ? (
                    <>
                      No rooms are free for these dates. Try different dates or{' '}
                      <Link to="/contact" className="underline font-medium hover:text-amber-900">
                        contact us
                      </Link>
                      .
                    </>
                  ) : (
                    <>
                      No rooms are free for these dates. Try different dates or{' '}
                      <Link to="/contact" className="underline font-medium hover:text-amber-900">
                        contact us
                      </Link>
                      .
                    </>
                  )}
                </p>
              </div>
            )}
          </motion.div>
        )}
      </div>
    </section>
  )
}

export default CheckAvailability
