import { Link } from 'react-router-dom'
import { CalendarRange, ChevronRight, ClipboardList, Mail, Phone, BedDouble } from 'lucide-react'
import type { BookingDraft } from '../../../lib/bookingDrafts'
import { relativeFromNow, formatStayRange, formatShortDate } from '../../utils/date'
import { Avatar } from '../ui/Avatar'
import { Card, CardDescription, CardTitle } from '../ui/Card'
import { cn } from '../../utils/cn'

interface AbandonedDraftsSectionProps {
  drafts: BookingDraft[]
  loading?: boolean
}

const stayLabel = (draft: BookingDraft): string => {
  if (draft.checkIn && draft.checkOut) return formatStayRange(draft.checkIn, draft.checkOut)
  if (draft.checkIn || draft.checkOut) return formatShortDate(draft.checkIn ?? draft.checkOut ?? '')
  return 'Dates not chosen'
}

const roomsLabel = (draft: BookingDraft): string => {
  if (draft.rooms.length === 0) return 'No rooms selected'
  return draft.rooms
    .map((room) => room.roomName || room.roomType || 'Room')
    .filter(Boolean)
    .join(', ')
}

const guestCount = (draft: BookingDraft): number =>
  draft.rooms.reduce((sum, room) => sum + room.adults + room.children, 0)

const contactHref = (draft: BookingDraft): { href: string; label: string; kind: 'phone' | 'email' } | null => {
  if (draft.phone.trim()) {
    return { href: `tel:${draft.phone.trim()}`, label: draft.phone.trim(), kind: 'phone' }
  }
  if (draft.email.trim()) {
    return { href: `mailto:${draft.email.trim()}`, label: draft.email.trim(), kind: 'email' }
  }
  return null
}

const SkeletonRow = () => (
  <div className="flex items-center gap-3 px-5 py-3.5">
    <div className="w-9 h-9 rounded-full bg-stone-100 shrink-0" />
    <div className="flex-1 space-y-2 min-w-0">
      <div className="h-3.5 w-36 rounded bg-stone-100" />
      <div className="h-3 w-48 rounded bg-stone-100" />
    </div>
    <div className="h-3 w-16 rounded bg-stone-100 shrink-0" />
  </div>
)

export const AbandonedDraftsSection = ({ drafts, loading }: AbandonedDraftsSectionProps) => {
  if (loading && drafts.length === 0) {
    return (
      <Card padded={false} className="overflow-hidden animate-pulse">
        <div className="px-5 pt-5 pb-4 border-b border-stone-100">
          <div className="h-4 w-44 rounded bg-stone-100" />
          <div className="h-3 w-64 rounded bg-stone-100 mt-2" />
        </div>
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </Card>
    )
  }

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="px-5 pt-5 pb-4 flex flex-wrap items-start justify-between gap-3 border-b border-stone-100">
        <div className="min-w-0 flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-forest-50 text-forest-700 flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <CardTitle className="flex flex-wrap items-center gap-2">
              Abandoned bookings
              {drafts.length > 0 ? (
                <span className="min-w-[1.5rem] h-6 px-2 rounded-full text-[11px] font-semibold tabular-nums inline-flex items-center justify-center bg-amber-100 text-amber-900">
                  {drafts.length}
                </span>
              ) : null}
            </CardTitle>
            <CardDescription>
              Guests who started a booking but never submitted
            </CardDescription>
          </div>
        </div>
        <Link
          to="/admin/abandoned-bookings?status=open"
          className="text-xs font-medium text-forest-700 hover:text-forest-900 inline-flex items-center gap-1 shrink-0 mt-1"
        >
          View all
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {drafts.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <span className="mx-auto w-11 h-11 rounded-2xl bg-stone-50 text-stone-400 flex items-center justify-center">
            <ClipboardList className="w-5 h-5" strokeWidth={1.5} />
          </span>
          <p className="mt-3 text-sm font-medium text-forest-700">All clear</p>
          <p className="mt-1 text-xs text-stone-500 max-w-xs mx-auto">
            Unfinished booking forms with a phone or email will show up here for follow-up.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-stone-100">
          {drafts.map((draft) => {
            const displayName = draft.name.trim() || 'Guest not named'
            const contact = contactHref(draft)
            const guests = guestCount(draft)
            const rooms = roomsLabel(draft)

            return (
              <li key={draft.id}>
                <div className="group flex items-stretch gap-0 hover:bg-cream/40 transition-colors">
                  <Link
                    to={`/admin/abandoned-bookings?id=${encodeURIComponent(draft.id)}`}
                    className="flex-1 min-w-0 flex items-start gap-3 px-5 py-3.5 focus:outline-none focus-visible:bg-cream/60"
                  >
                    <Avatar
                      name={draft.name.trim() || 'Guest'}
                      size="sm"
                      color="#8A6A2F"
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="text-sm font-medium text-forest-700 truncate">{displayName}</p>
                        <span className="text-[10px] font-medium uppercase tracking-wide text-amber-800 bg-amber-50 border border-amber-100 px-1.5 py-0.5 rounded">
                          Open
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-stone-600 inline-flex items-center gap-1.5 min-w-0">
                        <CalendarRange className="w-3 h-3 shrink-0 text-stone-400" />
                        <span className="truncate">{stayLabel(draft)}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-stone-500 inline-flex items-center gap-1.5 min-w-0">
                        <BedDouble className="w-3 h-3 shrink-0 text-stone-400" />
                        <span className="truncate">
                          {rooms}
                          {guests > 0
                            ? ` · ${guests} guest${guests === 1 ? '' : 's'}`
                            : ''}
                        </span>
                      </p>
                    </div>
                    <div className="hidden sm:flex flex-col items-end gap-1 shrink-0 pt-0.5">
                      <p className="text-[11px] font-medium text-stone-500 tabular-nums">
                        {relativeFromNow(draft.updatedAt)}
                      </p>
                      <ChevronRight
                        className={cn(
                          'w-4 h-4 text-stone-300 transition-transform',
                          'group-hover:text-stone-500 group-hover:translate-x-0.5'
                        )}
                      />
                    </div>
                  </Link>

                  {contact ? (
                    <div className="shrink-0 flex items-center pr-4 pl-1">
                      <a
                        href={contact.href}
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white',
                          'px-2.5 py-1.5 text-xs font-medium text-forest-700',
                          'hover:border-forest-200 hover:bg-forest-50 transition-colors',
                          'focus:outline-none focus-visible:ring-2 focus-visible:ring-forest-400'
                        )}
                        title={contact.kind === 'phone' ? 'Call guest' : 'Email guest'}
                        aria-label={
                          contact.kind === 'phone'
                            ? `Call ${contact.label}`
                            : `Email ${contact.label}`
                        }
                      >
                        {contact.kind === 'phone' ? (
                          <Phone className="w-3.5 h-3.5" />
                        ) : (
                          <Mail className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden md:inline max-w-[8.5rem] truncate">
                          {contact.label}
                        </span>
                      </a>
                    </div>
                  ) : (
                    <div className="shrink-0 w-4" aria-hidden />
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
