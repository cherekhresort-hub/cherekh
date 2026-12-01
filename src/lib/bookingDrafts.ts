import { getSupabase } from './supabase'
import {
  attributionToRpcPayload,
  getVisitAttribution,
  type VisitAttribution,
} from '../utils/attribution'

export type BookingDraftStatus = 'open' | 'contacted' | 'converted' | 'closed'

export interface BookingDraftRoom {
  roomType: string
  roomName?: string
  adults: number
  children: number
}

export interface BookingDraft {
  id: string
  clientKey: string
  name: string
  email: string
  phone: string
  checkIn: string | null
  checkOut: string | null
  rooms: BookingDraftRoom[]
  expectedArrivalTime: string
  specialRequests: string
  status: BookingDraftStatus
  source: string
  attribution: VisitAttribution
  createdAt: string
  updatedAt: string
}

export interface BookingDraftInput {
  clientKey: string
  name: string
  email: string
  phone: string
  checkIn?: string
  checkOut?: string
  rooms?: BookingDraftRoom[]
  expectedArrivalTime?: string
  specialRequests?: string
  attribution?: VisitAttribution
}

const CLIENT_KEY_STORAGE = 'cherekh_booking_draft_client_key'
export const BOOKING_DRAFTS_CHANGED_EVENT = 'cherekh:booking-drafts-changed'

type DraftRow = {
  id: string
  client_key: string
  name: string
  email: string
  phone: string
  check_in: string | null
  check_out: string | null
  rooms: BookingDraftRoom[] | null
  expected_arrival_time: string | null
  special_requests: string | null
  status: BookingDraftStatus
  source: string
  attribution: Record<string, string> | null
  created_at: string
  updated_at: string
}

const attributionFromRow = (raw: Record<string, string> | null | undefined): VisitAttribution => {
  if (!raw || typeof raw !== 'object') return {}
  return {
    utmSource: raw.utm_source || undefined,
    utmMedium: raw.utm_medium || undefined,
    utmCampaign: raw.utm_campaign || undefined,
    utmTerm: raw.utm_term || undefined,
    utmContent: raw.utm_content || undefined,
    gclid: raw.gclid || undefined,
    fbclid: raw.fbclid || undefined,
    referrer: raw.referrer || undefined,
    landingPath: raw.landing_path || undefined,
    capturedAt: raw.captured_at || undefined,
  }
}

const fromRow = (row: DraftRow): BookingDraft => ({
  id: row.id,
  clientKey: row.client_key,
  name: row.name ?? '',
  email: row.email ?? '',
  phone: row.phone ?? '',
  checkIn: row.check_in,
  checkOut: row.check_out,
  rooms: Array.isArray(row.rooms) ? row.rooms : [],
  expectedArrivalTime: row.expected_arrival_time ?? '',
  specialRequests: row.special_requests ?? '',
  status: row.status,
  source: row.source,
  attribution: attributionFromRow(row.attribution),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const notifyBookingDraftsChanged = (): void => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(BOOKING_DRAFTS_CHANGED_EVENT))
}

export const getOrCreateBookingDraftClientKey = (): string => {
  if (typeof window === 'undefined') return ''
  try {
    const existing = localStorage.getItem(CLIENT_KEY_STORAGE)?.trim()
    if (existing) return existing
    const key =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `draft_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(CLIENT_KEY_STORAGE, key)
    return key
  } catch {
    return `draft_${Date.now()}`
  }
}

export const clearBookingDraftClientKey = (): void => {
  if (typeof window === 'undefined') return
  try {
    localStorage.removeItem(CLIENT_KEY_STORAGE)
  } catch {
    // ignore
  }
}

export const upsertBookingDraft = async (input: BookingDraftInput): Promise<void> => {
  const supabase = getSupabase()
  if (!supabase) return

  const attribution = attributionToRpcPayload(input.attribution ?? getVisitAttribution())

  const { data, error } = await supabase.rpc('upsert_booking_draft', {
    p_client_key: input.clientKey,
    p_name: input.name.trim(),
    p_email: input.email.trim(),
    p_phone: input.phone.trim(),
    p_check_in: input.checkIn || null,
    p_check_out: input.checkOut || null,
    p_rooms: input.rooms ?? [],
    p_expected_arrival_time: input.expectedArrivalTime || null,
    p_special_requests: input.specialRequests || null,
    p_attribution: attribution,
  })

  if (error) {
    console.warn('[bookingDrafts] upsert failed:', error.message)
    return
  }

  const result = data as { ok?: boolean; error?: string } | null
  if (
    result &&
    result.ok === false &&
    result.error !== 'phone_required' &&
    result.error !== 'contact_required'
  ) {
    console.warn('[bookingDrafts] upsert rejected:', result.error)
  }
}

export const markBookingDraftConverted = async (clientKey?: string): Promise<void> => {
  const key = clientKey?.trim() || ''
  if (!key) {
    clearBookingDraftClientKey()
    return
  }

  const supabase = getSupabase()
  if (supabase) {
    try {
      await supabase.rpc('mark_booking_draft_converted', { p_client_key: key })
    } catch (err) {
      console.warn('[bookingDrafts] mark converted failed:', err)
    }
  }
  clearBookingDraftClientKey()
}

export const listBookingDrafts = async (): Promise<BookingDraft[]> => {
  const supabase = getSupabase()
  if (!supabase) return []

  const { data, error } = await supabase
    .from('booking_drafts')
    .select('*')
    .order('updated_at', { ascending: false })

  if (error) throw error
  return (data ?? []).map((row) => fromRow(row as DraftRow))
}

export const listOpenBookingDrafts = async (limit = 8): Promise<BookingDraft[]> => {
  const supabase = getSupabase()
  if (!supabase) return []

  const { data, error } = await supabase
    .from('booking_drafts')
    .select('*')
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return (data ?? []).map((row) => fromRow(row as DraftRow))
}

export const fetchOpenBookingDraftCount = async (): Promise<number> => {
  const supabase = getSupabase()
  if (!supabase) return 0

  const { count, error } = await supabase
    .from('booking_drafts')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'open')

  if (!error) return count ?? 0

  const { data, error: listError } = await supabase
    .from('booking_drafts')
    .select('id')
    .eq('status', 'open')
  if (listError) throw listError
  return data?.length ?? 0
}

export const setBookingDraftStatus = async (
  id: string,
  status: BookingDraftStatus
): Promise<void> => {
  const supabase = getSupabase()
  if (!supabase) throw new Error('Draft service is not configured.')

  const { error } = await supabase.from('booking_drafts').update({ status }).eq('id', id)
  if (error) throw error
  notifyBookingDraftsChanged()
}

export const deleteBookingDraft = async (id: string): Promise<void> => {
  const supabase = getSupabase()
  if (!supabase) throw new Error('Draft service is not configured.')

  const { error } = await supabase.from('booking_drafts').delete().eq('id', id)
  if (error) throw error
  notifyBookingDraftsChanged()
}
