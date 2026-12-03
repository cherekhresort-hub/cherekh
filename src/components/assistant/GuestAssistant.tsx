import { lazy, Suspense, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { MessageCircle, X } from 'lucide-react'
import { trackEvent } from '../../utils/analytics'

const GuestAssistantPanel = lazy(() => import('./GuestAssistantPanel'))

const OPEN_KEY = 'cherekh_assistant_open'

/** Pages with their own WhatsApp button and a form that should stay primary. */
const HIDDEN_PREFIXES = ['/booking', '/conference-room/booking', '/thank-you', '/conference-thank-you']

const GuestAssistant = () => {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(() => {
    try {
      return sessionStorage.getItem(OPEN_KEY) === '1'
    } catch {
      return false
    }
  })
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 1500)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    try {
      sessionStorage.setItem(OPEN_KEY, open ? '1' : '0')
    } catch {
      // ignore
    }
  }, [open])

  if (HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null
  if (!visible && !open) return null

  const toggle = () => {
    setOpen((prev) => {
      if (!prev) trackEvent('assistant_open', { page_path: pathname })
      return !prev
    })
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
      <AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2 }}
            className="origin-bottom-right"
          >
            <Suspense
              fallback={
                <div className="flex h-[min(36rem,calc(100dvh-7rem))] w-[min(24rem,calc(100vw-2rem))] items-center justify-center rounded-2xl border border-resort-heading/10 bg-cream shadow-2xl">
                  <span className="text-sm text-gray-500">Loading assistant…</span>
                </div>
              }
            >
              <GuestAssistantPanel onClose={() => setOpen(false)} />
            </Suspense>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        onClick={toggle}
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        whileHover={{ y: -2 }}
        className="group flex items-center gap-2 rounded-full bg-resort-heading py-3 pl-4 pr-5 text-white shadow-lg shadow-resort-heading/30 transition-shadow hover:shadow-xl"
        aria-label={open ? 'Close chat assistant' : 'Chat with Cherekh assistant'}
        aria-expanded={open}
      >
        {open ? <X className="h-5 w-5" /> : <MessageCircle className="h-5 w-5" />}
        <span className="text-sm font-semibold">{open ? 'Close' : 'Ask & book'}</span>
      </motion.button>
    </div>
  )
}

export default GuestAssistant
