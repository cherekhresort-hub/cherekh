import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  BOOKING_DRAFTS_CHANGED_EVENT,
  fetchOpenBookingDraftCount,
} from '../../lib/bookingDrafts'
import { getSupabase, isSupabaseConfigured } from '../../lib/supabase'

export const useBookingDraftsNavBadge = (enabled: boolean | null) => {
  const [openCount, setOpenCount] = useState(0)
  const channelId = useId()
  const lastGood = useRef(0)

  const refresh = useCallback(async () => {
    if (enabled === false) {
      lastGood.current = 0
      setOpenCount(0)
      return
    }
    if (enabled !== true) return

    try {
      const count = await fetchOpenBookingDraftCount()
      lastGood.current = count
      setOpenCount(count)
    } catch {
      setOpenCount(lastGood.current)
    }
  }, [enabled])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (enabled !== true) return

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
      .channel(`booking-drafts-nav-badge${channelId}`)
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

  return openCount
}
