type AnalyticsParams = Record<string, string | number | boolean | undefined>

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...args: unknown[]) => void
  }
}

const pushGtag = (event: string, params?: AnalyticsParams): void => {
  if (typeof window === 'undefined') return
  const payload = params
    ? Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined))
    : undefined

  if (typeof window.gtag === 'function') {
    window.gtag('event', event, payload)
    return
  }

  window.dataLayer = window.dataLayer || []
  window.dataLayer.push(['event', event, payload])
}

const markOnce = (key: string): boolean => {
  if (typeof window === 'undefined') return false
  const storageKey = `cherekh:tracked:${key}`
  try {
    if (sessionStorage.getItem(storageKey)) return false
    sessionStorage.setItem(storageKey, '1')
    return true
  } catch {
    return true
  }
}

/** Fire once per page view for thank-you / conversion screens. */
export const trackConversionOnce = (
  key: string,
  event: string,
  params?: AnalyticsParams
): void => {
  if (!markOnce(key)) return
  pushGtag(event, params)
}

export const trackEvent = (event: string, params?: AnalyticsParams): void => {
  pushGtag(event, params)
}

/** Booking funnel steps for GA4 exploration reports. */
export const trackCheckAvailability = (params: {
  checkIn: string
  checkOut: string
  guests: number
  results?: number
}): void => {
  trackEvent('check_availability', {
    event_category: 'booking_funnel',
    check_in: params.checkIn,
    check_out: params.checkOut,
    guests: params.guests,
    results: params.results,
  })
}

export const trackBeginBooking = (params?: {
  source?: string
  rooms?: number
  checkIn?: string
  checkOut?: string
}): void => {
  trackConversionOnce('begin_booking', 'begin_checkout', {
    event_category: 'booking_funnel',
    source: params?.source ?? 'booking_page',
    rooms: params?.rooms,
    check_in: params?.checkIn,
    check_out: params?.checkOut,
  })
}

export const trackSelectRoom = (params?: {
  roomCount?: number
  roomIds?: string
}): void => {
  trackEvent('select_room', {
    event_category: 'booking_funnel',
    rooms: params?.roomCount,
    room_ids: params?.roomIds,
  })
}

export const trackAddBookingDates = (params: {
  checkIn: string
  checkOut: string
}): void => {
  trackConversionOnce(`add_dates:${params.checkIn}:${params.checkOut}`, 'add_booking_dates', {
    event_category: 'booking_funnel',
    check_in: params.checkIn,
    check_out: params.checkOut,
  })
}

export const trackBookingSubmitAttempt = (params?: {
  rooms?: number
  hasPhone?: boolean
  hasEmail?: boolean
}): void => {
  trackEvent('booking_submit', {
    event_category: 'booking_funnel',
    rooms: params?.rooms,
    has_phone: params?.hasPhone,
    has_email: params?.hasEmail,
  })
}

export const trackBookingRequest = (params?: {
  bookingId?: string
  value?: number
  rooms?: number
}): void => {
  trackConversionOnce(
    `booking:${params?.bookingId ?? 'unknown'}`,
    'generate_lead',
    {
      event_category: 'booking',
      lead_type: 'room_booking',
      currency: 'BDT',
      value: params?.value,
      booking_id: params?.bookingId,
      rooms: params?.rooms,
    }
  )
  trackConversionOnce(`booking_custom:${params?.bookingId ?? 'unknown'}`, 'booking_request', {
    currency: 'BDT',
    value: params?.value,
    booking_id: params?.bookingId,
  })
}

export const trackContactInquiry = (): void => {
  trackConversionOnce('contact_inquiry', 'generate_lead', {
    event_category: 'inquiry',
    lead_type: 'contact_form',
  })
  trackConversionOnce('contact_inquiry_custom', 'contact_inquiry')
}

export const trackWhatsAppClick = (source: string): void => {
  trackEvent('contact', {
    event_category: 'whatsapp',
    method: 'whatsapp',
    source,
  })
}
