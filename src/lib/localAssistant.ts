/**
 * Rule-based guest assistant that runs entirely in the browser. It is used when no AI model is
 * configured. It reads the whole conversation each turn, asks for missing booking details in order,
 * and reuses the same availability, pricing and booking code as the AI assistant.
 */
import { publicRoomCatalog } from '../data/roomCatalog'
import { getRooms } from '../utils/rooms'
import {
  BOOKING_THANK_YOU_MESSAGE,
  checkAvailabilityTool,
  prepareBookingTool,
  type AssistantMessage,
  type AssistantMeta,
  type BookingProposal,
} from './guestAssistant'

type AcPref = 'any' | 'ac' | 'non-ac'
type AskKey = NonNullable<AssistantMeta['ask']>
type Topic = 'tour' | 'directions' | 'contact' | 'policy' | 'rooms' | 'facility'

interface Slots {
  checkIn?: string
  checkOut?: string
  adults?: number
  children?: number
  ac?: AcPref
  roomIds?: string[]
  name?: string
  phone?: string
  email?: string
  emailSkipped?: boolean
}

export interface LocalReply {
  message: AssistantMessage
  proposal?: BookingProposal
}

interface AvailabilityResult {
  ok: boolean
  error?: string
  suggested_rooms?: {
    id: string
    name: string
    bed: string
    cooling: string
    adults: number
    children: number
    nightly_total_bdt: number
  }[]
  available_rooms?: { id: string; name: string; bed: string; cooling: string }[]
  suggested_stay_total_bdt?: number
}

const MANAGER_PHONE = '+880 1886-508502'
const MAP_LINK = 'https://maps.app.goo.gl/Ua1TRS65CnaKy9qW9'
const DAY_MS = 86_400_000

/* ---------- dates ---------- */

const pad = (n: number) => String(n).padStart(2, '0')
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const utcDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const addDays = (iso: string, days: number) =>
  new Date(utcDate(iso).getTime() + days * DAY_MS).toISOString().slice(0, 10)
const nightsBetween = (from: string, to: string) =>
  Math.round((utcDate(to).getTime() - utcDate(from).getTime()) / DAY_MS)
const weekdayOf = (iso: string) => utcDate(iso).getUTCDay()
const formatDay = (iso: string) =>
  utcDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const isRealDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** Day + month without a year means the next upcoming occurrence. */
const resolveDay = (day: number, month: number, year?: number): string | undefined => {
  const today = todayIso()
  let y = year ?? Number(today.slice(0, 4))
  let iso = `${y}-${pad(month)}-${pad(day)}`
  if (year === undefined && iso < today) {
    y += 1
    iso = `${y}-${pad(month)}-${pad(day)}`
  }
  return isRealDate(iso) ? iso : undefined
}

const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const MONTH_NUMBER: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}
const monthNumber = (word: string) => MONTH_NUMBER[word.slice(0, 3)] ?? 0
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 }

interface DateFind {
  checkIn?: string
  checkOut?: string
  nights?: number
}

const parseDates = (t: string): DateFind => {
  // "18-20 dec", "18 dec to 20 jan"
  const range = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*${MONTH}?\\s*(?:to|-|–|till|until)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*${MONTH}\\b`
  )
  const r = t.match(range)
  if (r) {
    const checkIn = resolveDay(Number(r[1]), monthNumber(r[2] ?? r[4]))
    let checkOut = resolveDay(Number(r[3]), monthNumber(r[4]))
    if (checkIn && checkOut && checkOut <= checkIn) {
      checkOut = resolveDay(Number(r[3]), monthNumber(r[4]), Number(checkIn.slice(0, 4)) + 1)
    }
    return { checkIn, checkOut }
  }
  // "dec 20 to 22" (month first)
  const monthFirstRange = t.match(
    new RegExp(`\\b${MONTH}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|-|–|till|until)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b`)
  )
  if (monthFirstRange) {
    const month = monthNumber(monthFirstRange[1])
    const checkIn = resolveDay(Number(monthFirstRange[2]), month)
    let checkOut = resolveDay(Number(monthFirstRange[3]), month)
    if (checkIn && checkOut && checkOut <= checkIn) {
      checkOut = resolveDay(Number(monthFirstRange[3]), month, Number(checkIn.slice(0, 4)) + 1)
    }
    return { checkIn, checkOut }
  }

  const found: { index: number; iso: string }[] = []
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*${MONTH}\\b`, 'g'))) {
    const iso = resolveDay(Number(m[1]), monthNumber(m[2]))
    if (iso) found.push({ index: m.index ?? 0, iso })
  }
  // "dec 2 nights" and "dec 2 adults" are a month followed by a count, not a date.
  const monthFirst = new RegExp(
    `\\b${MONTH}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:nights?|adults?|people|persons?|guests?|kids?|children|child|pax|rooms?))`,
    'g'
  )
  for (const m of t.matchAll(monthFirst)) {
    const iso = resolveDay(Number(m[2]), monthNumber(m[1]))
    if (iso) found.push({ index: m.index ?? 0, iso })
  }
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    if (isRealDate(m[0])) found.push({ index: m.index ?? 0, iso: m[0] })
  }
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g)) {
    const iso = resolveDay(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined)
    if (iso) found.push({ index: m.index ?? 0, iso })
  }
  found.sort((a, b) => a.index - b.index)

  const nightsMatch = t.match(/\b(\d+|one|two|three|four|five|six|seven)\s+nights?\b/)
  const nights = nightsMatch ? Number(nightsMatch[1]) || NUMBER_WORDS[nightsMatch[1]] : undefined

  const today = todayIso()
  if (found.length > 0) return { checkIn: found[0].iso, checkOut: found[1]?.iso, nights }
  if (/\b(tonight|today)\b/.test(t)) return { checkIn: today, nights: 1 }
  if (/\btomorrow\b/.test(t)) return { checkIn: addDays(today, 1), nights: 1 }
  if (/\bweekend\b/.test(t)) {
    const daysToFriday = (5 - weekdayOf(today) + 7) % 7
    const friday = addDays(today, daysToFriday + (/next weekend/.test(t) ? 7 : 0))
    return { checkIn: friday, nights: 2 }
  }
  return { nights }
}

/* ---------- slot extraction (re-run over the conversation each turn) ---------- */

const applyDates = (s: Slots, d: DateFind) => {
  if (d.checkIn) {
    s.checkIn = d.checkIn
    s.checkOut = d.checkOut
  } else if (d.checkOut) {
    s.checkOut = d.checkOut
  }
  if (d.nights !== undefined && !d.checkOut && s.checkIn) s.checkOut = addDays(s.checkIn, d.nights)
}

const applyGuests = (s: Slots, t: string) => {
  const childMatch = t.match(/(\d+)\s*(?:kids?|children|child|infants?|babies)\b/)
  const children = childMatch
    ? Number(childMatch[1])
    : /\bwith (a |one )?(kid|child)\b/.test(t)
      ? 1
      : undefined
  const adultMatch = t.match(/(\d+)\s*adults?\b/)
  const totalMatch = t.match(
    /(\d+)\s*(?:people|persons?|guests?|pax|members?)\b|\b(?:we are|family of|group of|party of)\s*(\d+)\b|\b(\d+)\s+of us\b/
  )
  const total = totalMatch ? Number(totalMatch[1] ?? totalMatch[2] ?? totalMatch[3]) : undefined

  let adults = adultMatch ? Number(adultMatch[1]) : undefined
  if (adults === undefined && /\b(couple|two of us)\b/.test(t)) adults = 2
  if (adults === undefined && /\b(solo|alone|just me|only me|myself)\b/.test(t)) adults = 1
  if (adults === undefined && total !== undefined) adults = Math.max(1, total - (children ?? 0))

  if (adults !== undefined) {
    s.adults = adults
    s.children = children ?? 0
  } else if (children !== undefined) {
    s.children = children
  }
}

const applyAc = (s: Slots, t: string, prevAsk?: AskKey) => {
  if (/non[\s-]?ac\b|without ac\b|no ac\b|non[\s-]?air/.test(t)) s.ac = 'non-ac'
  else if (/\bac\b|air[\s-]?con/.test(t)) s.ac = 'ac'
  else if (/\b(either|both|doesn'?t matter|dont matter|no preference|any room( type)?|any type)\b/.test(t)) s.ac = 'any'
  else if (prevAsk === 'ac' && /\b(any|whatever|anything)\b/.test(t)) s.ac = 'any'
}

const applyRooms = (s: Slots, t: string) => {
  if (!/\brooms?\b/.test(t)) return
  const ids = [...t.matchAll(/\b(\d{3})\b/g)].map((m) => m[1])
  if (ids.length > 0) s.roomIds = ids
}

const cleanName = (value: string) =>
  value.split(/,|\s+(?:and|phone|email|mobile|number|my)\b/i)[0].replace(/[.!?]+$/, '').trim()

const applyName = (s: Slots, raw: string, prevAsk?: AskKey) => {
  const named = raw.match(/\b(?:my name is|name is|name:)\s+([A-Za-z][A-Za-z .'-]{1,40})/i)
  if (named) {
    const value = cleanName(named[1])
    if (value.length >= 2) s.name = value
    return
  }
  if (prevAsk === 'name') {
    const plain = raw.split(/[,\d@]|\s+(?:and|phone|email|mobile)\b/i)[0].trim()
    if (/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(plain)) s.name = plain
  }
}

const applyPhone = (s: Slots, raw: string, prevAsk?: AskKey) => {
  const compact = raw.replace(/[\s\-()]/g, '')
  const m = compact.match(/(?:\+?880|0)?(1[3-9]\d{8})(?!\d)/)
  if (m) s.phone = `0${m[1]}`
  else if (prevAsk === 'phone' && /^\+?\d{10,15}$/.test(compact)) s.phone = compact
}

const applyEmail = (s: Slots, raw: string, prevAsk?: AskKey) => {
  const found = raw.match(/[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}/i)
  if (found) s.email = found[0].toLowerCase()
  else if (/\b(skip|no email|don'?t have (an? )?email|dont have (an? )?email)\b/i.test(raw)) s.emailSkipped = true
  else if (prevAsk === 'email' && /\b(no|none|no thanks)\b/i.test(raw)) s.emailSkipped = true
}

/** Latest answer wins. Each user message is read with the question the assistant asked just before it. */
const mergeSlots = (scope: AssistantMessage[]): Slots => {
  const s: Slots = {}
  scope.forEach((msg, i) => {
    if (msg.role !== 'user' || !msg.content) return
    const raw = msg.content
    const t = raw.toLowerCase()
    const previous = i > 0 ? scope[i - 1] : undefined
    const prevAsk = previous?.role === 'assistant' ? previous.meta?.ask : undefined
    applyDates(s, parseDates(t))
    applyGuests(s, t)
    applyAc(s, t, prevAsk)
    applyRooms(s, t)
    applyName(s, raw, prevAsk)
    applyPhone(s, raw, prevAsk)
    applyEmail(s, raw, prevAsk)
  })
  return s
}

/* ---------- intent detection ---------- */

const BOOKING_RE = /\b(book|booking|bookings|booked|reserve|reservation|hold (a |the )?rooms?|(want|need|like) (a |the |two |three |some )?rooms?|room for|stay (with you|here|at))\b/
const TOUR_RE = /\b(tours?|itinerary|trip|plan (a |my |the )?(visit|stay|days?|tour|trip)|things to (do|see)|what (can|to) (i |we )?(see|do|visit)|places to (see|visit)|attractions|sightseeing|activit(y|ies)|dim pahar|nafakhum|tindu|boro pathor|tahzing ?dong|tomatungi|remakri|shoilo|chimbuk|nilgiri)\b/
const DIRECTIONS_RE = /\b(directions?|route|way to|getting (there|here)|how (do|can|to|should) (i |we |you )?(get|reach|go|travel|come)|from (dhaka|chittagong|chattogram|ctg)|alikadam|bus|chander ?gari|bike|map|location|where is|how far)\b/
const CONTACT_RE = /\b(call|contact|whatsapp|manager|speak (to|with)|talk to|human|staff|(your|the) (phone|number|contact))\b/
const POLICY_RE = /\b(extra beds?|extra guests?|per room|capacity|occupancy|max(imum)? (guests?|people)|how many (guests|people|persons)|policy|policies|cancel(l)?ation|refund|check[\s-]?in time|check[\s-]?out time|what time|o'clock)\b/
const ROOM_RE = /\b(rooms?|suites?|beds?|availab\w*|vacan\w*)\b/
const PRICE_RE = /\b(price|prices|rate|rates|cost|costs|how much|charges?|tariff|fare)\b/
const FACILITY_RE = /\b(wi-?fi|internet|starlink|power|electric\w*|generator|breakfast|food|restaurant|cuisine|menu|parking|facilit\w*|amenit\w*|laundry|hot water)\b/
const RESET_RE = /\b(start over|start again|new chat|reset|cancel (this|everything|my booking|the booking|the request))\b/
const CONFIRM_RE = /^(yes|yeah|yep|yup|ok|okay|confirm|sure|go ahead|book it|please do|correct|looks good|that's right)\b/
const THANKS_RE = /\b(thanks|thank you|thx|thank u|shukriya|dhonnobad)\b/
const GREET_RE = /^(hi|hello|hey|hola|salam|assalamu\s*alaikum|good (morning|afternoon|evening))\b/

const isBookingIntent = (t: string) => BOOKING_RE.test(t) && !/\b(tour|trip)s?\b/.test(t)

const classify = (t: string): Topic | undefined => {
  if (TOUR_RE.test(t)) return 'tour'
  if (DIRECTIONS_RE.test(t)) return 'directions'
  if (CONTACT_RE.test(t)) return 'contact'
  if (POLICY_RE.test(t)) return 'policy'
  if (ROOM_RE.test(t) || (PRICE_RE.test(t) && !FACILITY_RE.test(t))) return 'rooms'
  if (FACILITY_RE.test(t)) return 'facility'
  return undefined
}

/* ---------- replies ---------- */

const QUESTIONS: Record<AskKey, string> = {
  dates: 'When would you like to check in and check out? For example **18–20 Dec** or **this weekend**.',
  guests: 'How many adults and children are in your group?',
  ac: 'Would you like **AC**, **Non-AC**, or **either**?',
  name: 'What name should the booking be under?',
  phone: 'What is the best mobile number to confirm on?',
  email: 'Email for the confirmation? This is optional, so reply **skip** to leave it out.',
}

const taka = (amount: number) => `৳${Math.round(amount).toLocaleString('en-US')}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const partyText = (adults: number, children: number) =>
  children > 0
    ? `${plural(adults, 'adult')}, ${children} ${children === 1 ? 'child' : 'children'}`
    : plural(adults, 'adult')
const acLabel = (ac?: AcPref) => (ac === 'ac' ? 'AC' : ac === 'non-ac' ? 'Non-AC' : 'AC or Non-AC')
const isAcFeatures = (features: string[]) => features.some((f) => f === 'AC' || f === 'Air Conditioning')
const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join('\n\n')

const reply = (content: string, meta?: AssistantMeta, proposal?: BookingProposal): LocalReply => ({
  message: { role: 'assistant', content, meta },
  proposal,
})

/** Keep the pending question visible when a side question interrupts a booking. */
const resume = (res: LocalReply, flow: boolean, priorAsk?: AskKey): LocalReply => {
  if (!flow || !priorAsk || res.message.meta?.ask) return res
  return {
    ...res,
    message: {
      ...res.message,
      content: `${res.message.content ?? ''}\n\n${QUESTIONS[priorAsk]}`,
      meta: { ...res.message.meta, flow: true, ask: priorAsk },
    },
  }
}

const menuText = `Hi! I'm the Cherekh assistant. I can help you with:
- **Rooms and prices** for your dates
- **Booking** a room (I'll take your details, and you confirm)
- **Tour plans** around Thanchi
- **Directions** from Dhaka or Chittagong
- **Facilities**, check-in times and policies

What would you like to do?`

const DIRECTIONS_TEXT = `**Getting to Cherekh Center, Thanchi**

From **Dhaka** or **Chittagong**, there are two ways in:

1. **Via Bandarban:** travel to Bandarban, then chander gari or local bus to Thanchi (about 3–3.5 hours). On the way you can visit Shoilo Propat, Chimbuk and Nilgiri. A whole chander gari costs about BDT 7,000–9,000; bus fare is about BDT 350.
2. **Via Alikadam:** travel to Alikadam, then chander gari or bike to Thanchi (about 1–1.5 hours). You can enjoy Dim Pahar along the way. A whole chander gari costs about BDT 3,000–5,000; bike fare is BDT 500–750 per bike.

Map: ${MAP_LINK}`

const FACILITY_TEXT = `**What's included**
- Complimentary breakfast with every room
- Starlink internet
- 24/7 power
- In-house restaurant serving local cuisine
- Free parking space`

const POLICY_TEXT = `**Guests and rooms**
- Every room sleeps up to 5 guests. Extra guests beyond the bed occupancy are ৳1,000 per night each.
- Double bed rooms: 2 guests included, with up to 3 extra beds.
- Couple bed rooms: 3 guests included, with up to 2 extra beds.
- Extra bed: ৳1,000 per night. Children under 12 are not charged extra.

**Times**
- Check-in: 12:00 PM
- Check-out: 11:00 AM

For cancellation terms, see our Cancellation Policy page or call the manager.`

const CONTACT_TEXT = `You can reach the manager on **${MANAGER_PHONE}** (Cherekh Center). I can also take your booking details here, and our team confirms by phone.`

const tourText = (s: Slots): string => {
  const nights = s.checkIn && s.checkOut ? nightsBetween(s.checkIn, s.checkOut) : undefined
  const lines = [
    'Here is a tour plan for Thanchi. We can arrange vehicles, boats and guides for you.',
    '',
    '**Day 1 · Check-in**',
    '- Check in at Cherekh Center, have lunch and rest',
    '- Afternoon: visit Dim Pahar (BDT 2,500 round trip, vehicle arranged by us)',
    '',
  ]
  if (nights === undefined || nights >= 2) {
    lines.push(
      '**Day 2 · Choose one**',
      '- **Option A, Nafakhum:** breakfast, then a boat with a guide via Remakri (BDT 5,000–6,000 round trip). Lunch at Nafakhum, back for rest and dinner.',
      '- **Option B, Tindu and Tomatungi:** breakfast, then a boat with a guide to Tindu to bathe at Boro Pathor (BDT 4,000–5,000 round trip). Back for lunch and rest, then chander gari to Tomatungi (BDT 1,200–1,500 round trip). Dinner at Cherekh Center.',
      ''
    )
  }
  if (nights === undefined || nights >= 3) {
    lines.push(
      '**Day 3 · Tahzingdong**',
      '- Breakfast, then chander gari with a guide to Tahzingdong (BDT 6,500–7,500 round trip). Lunch there, back for rest and dinner.',
      ''
    )
  }
  if (nights !== undefined && nights >= 4) lines.push('Extra days: rest at Cherekh Center or repeat any trip above.', '')
  lines.push(
    '**Check-out day**',
    '- Breakfast at Cherekh Center, then check out.',
    '',
    'Guides cost about BDT 1,000–1,500 per day. Remakri, Tindu and Boro Pathor are river trips by boat; the rest go by chander gari. Dim Pahar and Tomatungi do not need a guide.'
  )
  return lines.join('\n')
}

const priceText = (): string => {
  const rooms = getRooms()
  const lines = publicRoomCatalog.map((entry) => {
    const price = rooms.find((r) => r.id === entry.id)?.price ?? entry.price
    return `- **${entry.name}** · ${entry.bedType} · ${isAcFeatures(entry.features) ? 'AC' : 'Non-AC'} · ${taka(price)}/night`
  })
  return join(
    '**Room rates** (breakfast included for every guest):',
    lines.join('\n'),
    'Tell me your dates and number of guests and I will check which rooms are free.'
  )
}

const buildAvailabilityText = (a: AvailabilityResult, checkIn: string, checkOut: string, s: Slots): string => {
  const party = partyText(s.adults ?? 1, s.children ?? 0)
  const nights = nightsBetween(checkIn, checkOut)
  const dates = `${formatDay(checkIn)} – ${formatDay(checkOut)} (${plural(nights, 'night')})`
  if (!a.suggested_rooms?.length) {
    const free = a.available_rooms ?? []
    return join(
      `I couldn't fit **${party}** into ${acLabel(s.ac)} rooms for ${dates}.`,
      free.length > 0
        ? `Rooms free for these dates: ${free.map((r) => `${r.name} (${r.cooling})`).join(', ')}.`
        : 'No rooms are free for these dates.'
    )
  }
  const lines = a.suggested_rooms.map(
    (r) => `- **${r.name}** (${r.bed}, ${r.cooling}) · ${partyText(r.adults, r.children)} · ${taka(r.nightly_total_bdt)}/night`
  )
  return join(
    `Here is the split I suggest for **${party}**, ${dates}:`,
    lines.join('\n'),
    `**Total: ${taka(a.suggested_stay_total_bdt ?? 0)}** · breakfast included for every guest.`
  )
}

/* ---------- booking flow ---------- */

const bookingStage = async (scope: AssistantMessage[]): Promise<LocalReply> => {
  const s = mergeSlots(scope)
  const ask = (content: string, key: AskKey) => reply(content, { flow: true, ask: key })

  if (!s.checkIn) return ask(QUESTIONS.dates, 'dates')
  if (!s.checkOut) {
    return ask(`Check-in noted for **${formatDay(s.checkIn)}**. What is your check-out date, or how many nights?`, 'dates')
  }
  if (s.checkIn < todayIso()) return ask('That check-in date has already passed. Which dates would you like?', 'dates')
  if (s.checkOut <= s.checkIn) return ask('Check-out has to be after check-in. Which dates would you like?', 'dates')
  if (s.adults === undefined) return ask(QUESTIONS.guests, 'guests')
  if (!s.ac) return ask(QUESTIONS.ac, 'ac')

  const checkIn = s.checkIn
  const checkOut = s.checkOut
  const adults = s.adults
  const children = s.children ?? 0
  const partySig = JSON.stringify({ ci: checkIn, co: checkOut, a: adults, c: children, ac: s.ac, r: s.roomIds ?? [] })

  let availability: AvailabilityResult
  try {
    availability = (await checkAvailabilityTool({
      check_in: checkIn,
      check_out: checkOut,
      adults,
      children,
      room_type: s.ac,
    })) as AvailabilityResult
  } catch {
    return reply(`I couldn't check availability just now. Please try again in a moment, or call the manager on ${MANAGER_PHONE}.`, { flow: true })
  }
  if (!availability.ok) return ask(`${availability.error ?? 'Those dates do not work.'} Which dates would you like?`, 'dates')

  const availabilityText = buildAvailabilityText(availability, checkIn, checkOut, s)
  const shownBefore = scope.some((m) => m.role === 'assistant' && m.meta?.availSig === partySig)
  const meta = { flow: true, availSig: partySig }

  if (!availability.suggested_rooms?.length) {
    return reply(
      join(availabilityText, 'Try other dates, or say **AC**, **Non-AC** or **either** to change the room type.'),
      { ...meta, ask: 'dates' }
    )
  }

  // Show the room split once per party; later questions don't repeat it.
  const availText = shownBefore ? undefined : availabilityText
  const afterAvailability = (key: AskKey, question: string) => reply(join(availText, question), { ...meta, ask: key })
  if (!s.name) return afterAvailability('name', QUESTIONS.name)
  if (!s.phone) return afterAvailability('phone', QUESTIONS.phone)
  if (s.email === undefined && !s.emailSkipped) return afterAvailability('email', QUESTIONS.email)

  const fullSig = JSON.stringify({
    ci: checkIn, co: checkOut, a: adults, c: children, ac: s.ac, r: s.roomIds ?? [], n: s.name, p: s.phone, e: s.email ?? '',
  })
  if (scope.some((m) => m.role === 'assistant' && m.meta?.summarySig === fullSig)) {
    return reply('Your summary is above. Tap **Confirm booking** to send the request, or tell me what you would like to change.', {
      ...meta,
      summarySig: fullSig,
    })
  }

  const { result, proposal } = await prepareBookingTool({
    check_in: checkIn,
    check_out: checkOut,
    adults,
    children,
    room_type: s.ac,
    name: s.name,
    phone: s.phone,
    email: s.email ?? '',
    room_ids: s.roomIds,
  })
  if (!proposal) {
    return reply(`I couldn't prepare that booking: ${String(result.error ?? 'please try different rooms or dates')}.`, meta)
  }
  return {
    message: {
      role: 'assistant',
      content: 'Here is your booking summary. Check the details below and tap **Confirm booking** to send your request. Our team confirms by phone or WhatsApp.',
      meta: { ...meta, summarySig: fullSig },
    },
    proposal,
  }
}

/* ---------- entry point ---------- */

const lastIndex = <T,>(items: T[], test: (item: T) => boolean) => {
  for (let i = items.length - 1; i >= 0; i -= 1) if (test(items[i])) return i
  return -1
}

/** Answers the latest guest message from the full conversation. Only uses the browser's own data. */
export const respondLocally = async (history: AssistantMessage[]): Promise<LocalReply> => {
  const lastUser = lastIndex(history, (m) => m.role === 'user')
  if (lastUser < 0) return reply(menuText)
  const t = (history[lastUser].content ?? '').toLowerCase().trim()

  const cutoff = lastIndex(
    history.slice(0, lastUser),
    (m) => m.role === 'assistant' && (m.meta?.kind === 'reset' || (m.content ?? '').startsWith(BOOKING_THANK_YOU_MESSAGE))
  )
  const scope = history.slice(cutoff + 1, lastUser + 1)
  const priorIndex = lastIndex(scope.slice(0, -1), (m) => m.role === 'assistant')
  const priorMeta = priorIndex >= 0 ? scope[priorIndex].meta : undefined
  const flow = Boolean(priorMeta?.flow || priorMeta?.ask)

  if (RESET_RE.test(t)) return reply("No problem, let's start fresh. What can I help you with?", { kind: 'reset' })
  if (priorMeta?.summarySig && CONFIRM_RE.test(t)) {
    return reply('Tap **Confirm booking** on the summary above to send your request. Tell me if anything needs changing first.', {
      flow: true,
      summarySig: priorMeta.summarySig,
    })
  }

  const topic = classify(t)
  // A message that names dates or a party size is a booking query even without the word "book".
  const mentionsStay = Boolean(parseDates(t).checkIn || parseDates(t).nights) || /\b\d+\s*(adults?|people|guests?|persons?)\b/.test(t)
  // Phone numbers and emails in a message are booking details, even when they contain "number".
  const givesDetails = /@|\d{9,}/.test(t)
  if (isBookingIntent(t) || (flow && (!topic || givesDetails)) || (!topic && mentionsStay)) {
    return bookingStage(scope)
  }

  const withContext = (res: LocalReply) => resume(res, flow, priorMeta?.ask)
  // Information answers end by inviting dates, so the guest moves straight into a booking.
  const invite = (content: string) =>
    flow ? withContext(reply(content)) : reply(`${content}\n\n${QUESTIONS.dates}`, { flow: true, ask: 'dates' })
  if (topic === 'tour') {
    const slots = mergeSlots(scope)
    return slots.checkIn ? withContext(reply(tourText(slots))) : invite(tourText(slots))
  }
  if (topic === 'directions') return invite(DIRECTIONS_TEXT)
  if (topic === 'contact') return withContext(reply(CONTACT_TEXT))
  if (topic === 'policy') return withContext(reply(POLICY_TEXT))
  if (topic === 'facility') return invite(FACILITY_TEXT)
  if (topic === 'rooms') {
    const s = mergeSlots(scope)
    if (s.checkIn || s.adults !== undefined) return bookingStage(scope)
    return reply(priceText(), { flow: true, ask: 'dates' })
  }
  if (THANKS_RE.test(t)) return reply('You are welcome! Is there anything else I can help you with?')
  if (GREET_RE.test(t)) return reply(menuText)
  return withContext(
    reply(
      `Sorry, I didn't catch that. You can ask about **rooms and booking**, a **tour plan**, **directions**, or **facilities**. For anything else, call the manager on ${MANAGER_PHONE}.`
    )
  )
}