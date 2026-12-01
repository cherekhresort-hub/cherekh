import { useCallback, useEffect, useId, useState } from 'react'
import {
  BOOKING_DRAFTS_CHANGED_EVENT,
  listOpenBookingDrafts,
  type BookingDraft,
} from '../../lib/bookingDrafts'
import { getSupabase, isSupabaseConfigured } from '../../lib/supabase'

/**
 * Open abandoned booking drafts for the dashboard panel.
 * Refreshes on local mutations and realtime table changes.
 */
export const useDashboardAbandonedDrafts = (enabled: boolean) => {
  const [drafts, setDrafts] = useState<BookingDraft[]>([])
  const [loading, setLoading] = useState(enabled)
  const channelId = useId()

  const refresh = useCallback(async () => {
    if (!enabled) {
      setDrafts([])
      setLoading(false)
      return
    }

    try {
      const rows = await listOpenBookingDrafts(8)
      setDrafts(rows)
    } catch {
      // Keep last good list on transient errors.
    } finally {
      setLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    setLoading(enabled)
    void refresh()
  }, [enabled, refresh])

  useEffect(() => {
    if (!enabled) return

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
      .channel(`dashboard-abandoned-drafts${channelId}`)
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
  }, [channelId, enabled, refresh])

  return { drafts, loading, count: drafts.length }
}
