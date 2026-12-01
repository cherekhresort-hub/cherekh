import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Trash2, UserRoundSearch } from 'lucide-react'
import { TopBar } from '../components/layout/TopBar'
import { Tabs } from '../components/ui/Tabs'
import { Card } from '../components/ui/Card'
import { Select } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { PageSkeleton } from '../components/ui/Skeleton'
import { useToast } from '../components/ui/Toast'
import { useBookingDrafts } from '../hooks/useBookingDrafts'
import { useAuth } from '../../contexts/AuthProvider'
import type { BookingDraftStatus } from '../../lib/bookingDrafts'
import { confirmDelete } from '../utils/confirmDelete'
import { cn } from '../utils/cn'
import { formatAttributionLabel } from '../../utils/attribution'

type Filter = 'all' | BookingDraftStatus

const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

const statusTone: Record<BookingDraftStatus, string> = {
  open: 'text-amber-700 bg-amber-50 border-amber-200',
  contacted: 'text-sky-700 bg-sky-50 border-sky-200',
  converted: 'text-forest-700 bg-forest-50 border-forest-200',
  closed: 'text-stone-600 bg-stone-50 border-stone-200',
}

const AbandonedBookings = () => {
  const toast = useToast()
  const { isAdmin } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const deepLinkHandled = useRef<string | null>(null)
  const { drafts, loading, error, counts, updateStatus, remove } = useBookingDrafts()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('open')
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    let list = drafts
    if (filter !== 'all') list = list.filter((d) => d.status === filter)
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      list = list.filter((item) =>
        [
          item.name,
          item.email,
          item.phone,
          item.specialRequests,
          item.checkIn,
          item.checkOut,
          formatAttributionLabel(item.attribution),
          item.attribution.landingPath,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
    }
    return list
  }, [drafts, filter, search])

  useEffect(() => {
    const statusParam = searchParams.get('status')
    if (
      statusParam === 'open' ||
      statusParam === 'contacted' ||
      statusParam === 'converted' ||
      statusParam === 'closed'
    ) {
      setFilter(statusParam)
      setSearchParams(
        (params) => {
          params.delete('status')
          return params
        },
        { replace: true }
      )
    }
  }, [searchParams, setSearchParams])

  useEffect(() => {
    const id = searchParams.get('id')
    if (!id || drafts.length === 0) return
    if (deepLinkHandled.current === id) return

    const draft = drafts.find((d) => d.id === id)
    if (!draft) return

    deepLinkHandled.current = id
    setHighlightId(id)
    setFilter(draft.status)
    setSearchParams(
      (params) => {
        params.delete('id')
        return params
      },
      { replace: true }
    )

    window.setTimeout(() => {
      document.getElementById(`draft-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 150)
    window.setTimeout(() => setHighlightId(null), 4000)
  }, [drafts, searchParams, setSearchParams])

  const onStatusChange = async (id: string, next: BookingDraftStatus) => {
    setUpdatingId(id)
    try {
      await updateStatus(id, next)
      toast.success('Draft updated', `Status changed to ${next}.`)
    } catch {
      toast.error('Failed to update draft')
    } finally {
      setUpdatingId(null)
    }
  }

  const onDelete = async (id: string, label: string) => {
    if (!isAdmin) return
    const ok = await confirmDelete({
      title: 'Delete abandoned booking?',
      text: `Delete draft for ${label}? This cannot be undone.`,
    })
    if (!ok) return
    setDeletingId(id)
    try {
      await remove(id)
      toast.success('Draft deleted')
    } catch {
      toast.error('Failed to delete draft')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <>
      <TopBar
        title="Abandoned bookings"
        description="Visitors who entered booking details but did not submit"
        search={{ value: search, onChange: setSearch, placeholder: 'Search name, phone, email…' }}
      />
      <main className="px-4 lg:px-8 py-6 space-y-4">
        <div className="-mx-1 px-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Tabs<Filter>
            value={filter}
            onChange={setFilter}
            className="w-max"
            items={[
              { value: 'open', label: 'Open', count: counts.open },
              { value: 'contacted', label: 'Contacted', count: counts.contacted },
              { value: 'converted', label: 'Converted', count: counts.converted },
              { value: 'closed', label: 'Closed', count: counts.closed },
              { value: 'all', label: 'All', count: counts.all },
            ]}
          />
        </div>

        {error && (
          <Card className="border border-red-200 bg-red-50 text-red-700">
            <p className="text-sm">{error}</p>
          </Card>
        )}

        {loading ? (
          <PageSkeleton variant="table" count={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<UserRoundSearch className="w-6 h-6" />}
            title="No abandoned bookings"
            description="When someone types a phone or email on the booking form and leaves without submitting, they will appear here."
          />
        ) : (
          <Card padded={false} className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-cream/85 backdrop-blur z-10">
                  <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                    <th className="py-3 px-4 font-medium">Guest</th>
                    <th className="py-3 px-4 font-medium">Phone</th>
                    <th className="py-3 px-4 font-medium hidden md:table-cell">Email</th>
                    <th className="py-3 px-4 font-medium">Stay</th>
                    <th className="py-3 px-4 font-medium">Rooms</th>
                    <th className="py-3 px-4 font-medium hidden lg:table-cell">Source</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium hidden xl:table-cell">Updated</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filtered.map((draft) => (
                    <tr
                      key={draft.id}
                      id={`draft-${draft.id}`}
                      className={cn(
                        'hover:bg-cream/50 transition-colors',
                        highlightId === draft.id && 'bg-forest-50/70'
                      )}
                    >
                      <td className="py-3 px-4 min-w-[9rem]">
                        <p className="font-medium text-forest-700 truncate max-w-[12rem]">
                          {draft.name.trim() || 'Name not entered'}
                        </p>
                        {draft.specialRequests ? (
                          <p className="text-xs text-stone-500 truncate max-w-[14rem] mt-0.5">
                            {draft.specialRequests}
                          </p>
                        ) : null}
                        <p className="md:hidden text-xs text-stone-500 truncate max-w-[14rem] mt-0.5">
                          {draft.email || 'No email'}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {draft.phone ? (
                          <a href={`tel:${draft.phone}`} className="text-forest-700 hover:underline">
                            {draft.phone}
                          </a>
                        ) : (
                          <span className="text-stone-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 hidden md:table-cell max-w-[14rem]">
                        {draft.email ? (
                          <a
                            href={`mailto:${draft.email}`}
                            className="text-forest-700 hover:underline truncate block"
                          >
                            {draft.email}
                          </a>
                        ) : (
                          <span className="text-stone-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-stone-700">
                        {draft.checkIn && draft.checkOut
                          ? `${draft.checkIn} → ${draft.checkOut}`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-stone-700 whitespace-normal">
                        {draft.rooms.length === 0 ? (
                          <span className="text-stone-400">—</span>
                        ) : (
                          <ul className="space-y-0.5">
                            {draft.rooms.map((room, index) => {
                              const guests = room.adults + room.children
                              return (
                                <li key={`${draft.id}-room-${index}`}>
                                  {room.roomName || room.roomType || 'Room'}
                                  <span className="text-stone-500">
                                    {' '}
                                    · {guests} guest{guests === 1 ? '' : 's'}
                                    {room.children > 0
                                      ? ` (${room.adults}A · ${room.children}C)`
                                      : ''}
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </td>
                      <td className="py-3 px-4 hidden lg:table-cell max-w-[12rem]">
                        {formatAttributionLabel(draft.attribution) ? (
                          <div>
                            <p className="text-stone-700">
                              {formatAttributionLabel(draft.attribution)}
                            </p>
                            {draft.attribution.landingPath ? (
                              <p className="text-[11px] text-stone-400 mt-0.5">
                                {draft.attribution.landingPath}
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-stone-400">Direct</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={cn(
                            'inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium border capitalize',
                            statusTone[draft.status]
                          )}
                        >
                          {draft.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 hidden xl:table-cell whitespace-nowrap text-stone-500 text-xs">
                        {formatDateTime(draft.updatedAt)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Select
                            value={draft.status}
                            disabled={updatingId === draft.id}
                            onChange={(e) =>
                              void onStatusChange(draft.id, e.target.value as BookingDraftStatus)
                            }
                            aria-label={`Status for ${draft.name || draft.phone || draft.email}`}
                            className="w-auto min-w-[8.5rem]"
                          >
                            <option value="open">Open</option>
                            <option value="contacted">Contacted</option>
                            <option value="converted">Converted</option>
                            <option value="closed">Closed</option>
                          </Select>
                          {isAdmin && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-600 hover:bg-red-50"
                              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                              disabled={deletingId === draft.id}
                              onClick={() =>
                                void onDelete(
                                  draft.id,
                                  draft.name.trim() || draft.phone || draft.email || 'this draft'
                                )
                              }
                            >
                              Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </main>
    </>
  )
}

export default AbandonedBookings
