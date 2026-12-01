import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import {
  BOOKING_DRAFTS_CHANGED_EVENT,
  deleteBookingDraft,
  listBookingDrafts,
  setBookingDraftStatus,
  type BookingDraft,
  type BookingDraftStatus,
} from '../../lib/bookingDrafts'
import { getSupabase, isSupabaseConfigured } from '../../lib/supabase'
import { logStaffActivity } from '../../lib/staffActivityLog'

export const useBookingDrafts = () => {
  const [drafts, setDrafts] = useState<BookingDraft[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const channelId = useId()

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listBookingDrafts()
      setDrafts(rows)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load abandoned bookings.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onChange = () => {
      void refresh()
    }
    window.addEventListener(BOOKING_DRAFTS_CHANGED_EVENT, onChange)

    if (!isSupabaseConfigured()) {
      return () => window.removeEventListener(BOOKING_DRAFTS_CHANGED_EVENT, onChange)
    }

    const supabase = getSupabase()
    if (!supabase) {
      return () => window.removeEventListener(BOOKING_DRAFTS_CHANGED_EVENT, onChange)
    }

    const channel = supabase
      .channel(`booking-drafts-admin${channelId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'booking_drafts' },
        () => onChange()
      )
      .subscribe()

    return () => {
      window.removeEventListener(BOOKING_DRAFTS_CHANGED_EVENT, onChange)
      void supabase.removeChannel(channel)
    }
  }, [channelId, refresh])

  const updateStatus = useCallback(
    async (id: string, status: BookingDraftStatus) => {
      const item = drafts.find((d) => d.id === id)
      await setBookingDraftStatus(id, status)
      void logStaffActivity({
        category: 'booking',
        action: 'booking_draft.status',
        title: 'Abandoned booking updated',
        message: `${item?.name || item?.phone || item?.email || 'Draft'} → ${status}`,
        entityId: id,
      })
      setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, status } : d)))
    },
    [drafts]
  )

  const remove = useCallback(
    async (id: string) => {
      const item = drafts.find((d) => d.id === id)
      await deleteBookingDraft(id)
      void logStaffActivity({
        category: 'booking',
        action: 'booking_draft.deleted',
        title: 'Abandoned booking deleted',
        message: item
          ? `${item.name || 'Guest'} (${item.phone || item.email || 'no contact'})`
          : 'Draft removed',
        entityId: id,
      })
      setDrafts((prev) => prev.filter((d) => d.id !== id))
    },
    [drafts]
  )

  const counts = useMemo(() => {
    const base = { all: drafts.length, open: 0, contacted: 0, converted: 0, closed: 0 }
    drafts.forEach((d) => {
      base[d.status] += 1
    })
    return base
  }, [drafts])

  return { drafts, loading, error, counts, refresh, updateStatus, remove }
}
