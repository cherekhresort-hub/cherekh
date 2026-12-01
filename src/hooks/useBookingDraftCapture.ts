import { useEffect, useRef } from 'react'
import {
  getOrCreateBookingDraftClientKey,
  upsertBookingDraft,
  type BookingDraftRoom,
} from '../lib/bookingDrafts'
import { isValidEmail, isValidPhone } from '../utils/validation'

interface BookingDraftCaptureInput {
  enabled: boolean
  name: string
  email: string
  phone: string
  checkIn: string
  checkOut: string
  rooms: BookingDraftRoom[]
  expectedArrivalTime?: string
  specialRequests?: string
}

/**
 * Quietly syncs in-progress booking form details once a valid phone or email
 * is present, so staff can follow up if the visitor never submits.
 */
export const useBookingDraftCapture = (input: BookingDraftCaptureInput): void => {
  const latest = useRef(input)
  latest.current = input

  useEffect(() => {
    if (!input.enabled) return

    const timer = window.setTimeout(() => {
      const draft = latest.current
      if (!draft.enabled) return
      if (!isValidPhone(draft.phone) && !isValidEmail(draft.email)) return

      const clientKey = getOrCreateBookingDraftClientKey()
      if (!clientKey) return

      void upsertBookingDraft({
        clientKey,
        name: draft.name,
        email: draft.email,
        phone: draft.phone,
        checkIn: draft.checkIn || undefined,
        checkOut: draft.checkOut || undefined,
        rooms: draft.rooms.filter((room) => room.roomType),
        expectedArrivalTime: draft.expectedArrivalTime,
        specialRequests: draft.specialRequests,
      })
    }, 2500)

    return () => window.clearTimeout(timer)
  }, [
    input.enabled,
    input.name,
    input.email,
    input.phone,
    input.checkIn,
    input.checkOut,
    input.expectedArrivalTime,
    input.specialRequests,
    // rooms identity: stringify for stable debounce dependency
    JSON.stringify(input.rooms),
  ])
}
