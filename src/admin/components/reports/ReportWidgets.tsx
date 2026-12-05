import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { Card, CardDescription, CardTitle } from '../ui/Card'
import { formatBDT } from '../../utils/format'
import { cn } from '../../utils/cn'
import { pctChange, type AgeingRow, type HotelKpis } from '../../../lib/finance/hotelKpis'

/** Change vs a comparison period. `invert` marks metrics where lower is better. */
export const DeltaChip = ({
  current,
  previous,
  label,
  invert = false,
  points = false,
}: {
  current: number
  previous: number | null | undefined
  label: string
  invert?: boolean
  /** Show the difference in percentage points (for rates already expressed as 0–1). */
  points?: boolean
}) => {
  if (previous === null || previous === undefined) return null
  const change = points ? current - previous : pctChange(current, previous)
  if (change === null) {
    return <span className="text-[10px] text-stone-400">{label ? `${label}: no data` : 'no data'}</span>
  }
  const flat = Math.abs(change) < 0.005
  const good = flat ? null : invert ? change < 0 : change > 0
  const Icon = flat ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight
  const text = points ? `${change > 0 ? '+' : ''}${Math.round(change * 1000) / 10} pts` : `${change > 0 ? '+' : ''}${Math.round(change * 100)}%`
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
        good === null && 'bg-stone-100 text-stone-600',
        good === true && 'bg-forest-50 text-forest-700',
        good === false && 'bg-red-50 text-red-700'
      )}
      title={`${label}`}
    >
      <Icon className="w-3 h-3" />
      {text} <span className="font-normal opacity-75">{label}</span>
    </span>
  )
}

export const OccupancyBar = ({ value }: { value: number }) => {
  const pct = Math.min(100, Math.round(value * 100))
  return (
    <span className="inline-flex items-center gap-2 justify-end">
      <span className="w-14 h-1.5 rounded-full bg-stone-100 overflow-hidden hidden sm:inline-block">
        <span className="block h-full bg-forest-500" style={{ width: `${Math.max(pct > 0 ? 2 : 0, pct)}%` }} />
      </span>
      <span className="w-9 text-right">{pct}%</span>
    </span>
  )
}

export const AgeingList = ({ rows, emptyText = 'Nothing outstanding.' }: { rows: AgeingRow[]; emptyText?: string }) => {
  const total = rows.reduce((s, r) => s + r.amount, 0)
  if (total <= 0.5) return <p className="text-sm text-stone-500 py-4 text-center">{emptyText}</p>
  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const share = r.amount / total
        const late = r.bucket === '61–90 days' || r.bucket === '90+ days'
        return (
          <div key={r.bucket}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className={cn('text-stone-700', late && r.amount > 0 && 'text-red-700 font-medium')}>
                {r.bucket}
                {r.count > 0 && <span className="ml-1 text-[11px] text-stone-400">({r.count})</span>}
              </span>
              <span className="tabular-nums">{r.amount > 0 ? formatBDT(Math.round(r.amount)) : '-'}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-stone-100 overflow-hidden">
              <div
                className={cn('h-full', late ? 'bg-red-500' : r.bucket === 'Not yet due' ? 'bg-stone-300' : 'bg-amber-500')}
                style={{ width: `${r.amount > 0 ? Math.max(2, Math.round(share * 100)) : 0}%` }}
              />
            </div>
          </div>
        )
      })}
      <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-medium text-forest-700">
        <span>Total</span>
        <span className="tabular-nums">{formatBDT(Math.round(total))}</span>
      </div>
    </div>
  )
}

const KpiTile = ({
  label,
  value,
  hint,
  children,
}: {
  label: string
  value: string
  hint?: string
  children?: React.ReactNode
}) => (
  <div className="rounded-2xl bg-white border border-stone-100 shadow-soft p-3.5 min-w-0">
    <p className="text-[11px] uppercase tracking-wide text-stone-500 font-medium">{label}</p>
    <p className="font-serif text-xl xl:text-2xl mt-1.5 truncate text-forest-700">{value}</p>
    {hint && <p className="text-[11px] text-stone-500 mt-0.5 truncate">{hint}</p>}
    {children && <div className="mt-2 flex flex-wrap gap-1">{children}</div>}
  </div>
)

const nights = (n: number) => `${Math.round(n * 10) / 10} night${Math.round(n * 10) / 10 === 1 ? '' : 's'}`

export const HotelPerformance = ({
  kpis,
  prev,
  lastYear,
}: {
  kpis: HotelKpis
  prev: HotelKpis | null
  lastYear: HotelKpis | null
}) => (
  <Card padded={false} className="p-6">
    <CardTitle>Hotel performance</CardTitle>
    <CardDescription className="mb-4">
      Guest rooms only · {kpis.days} day{kpis.days === 1 ? '' : 's'}, {kpis.availableRoomNights} room nights available
      {prev ? ' · compared with the previous period and the same period last year' : ''}
    </CardDescription>
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      <KpiTile label="Occupancy" value={`${Math.round(kpis.occupancy * 100)}%`} hint={`${kpis.roomNightsSold} nights sold`}>
        <DeltaChip current={kpis.occupancy} previous={prev?.occupancy} label="prev" points />
        <DeltaChip current={kpis.occupancy} previous={lastYear?.occupancy} label="LY" points />
      </KpiTile>
      <KpiTile label="ADR" value={formatBDT(Math.round(kpis.adr))} hint="Avg room rent per night sold">
        <DeltaChip current={kpis.adr} previous={prev?.adr} label="prev" />
        <DeltaChip current={kpis.adr} previous={lastYear?.adr} label="LY" />
      </KpiTile>
      <KpiTile label="RevPAR" value={formatBDT(Math.round(kpis.revpar))} hint="Room rent per available night">
        <DeltaChip current={kpis.revpar} previous={prev?.revpar} label="prev" />
        <DeltaChip current={kpis.revpar} previous={lastYear?.revpar} label="LY" />
      </KpiTile>
      <KpiTile label="Avg stay" value={nights(kpis.avgLengthOfStay)} hint={`${kpis.arrivals} arrival${kpis.arrivals === 1 ? '' : 's'}`}>
        <DeltaChip current={kpis.avgLengthOfStay} previous={prev?.avgLengthOfStay} label="prev" />
      </KpiTile>
      <KpiTile label="Booking lead time" value={`${Math.round(kpis.avgLeadTimeDays)} days`} hint="Booked → check-in, on average">
        <DeltaChip current={kpis.avgLeadTimeDays} previous={prev?.avgLeadTimeDays} label="prev" />
      </KpiTile>
      <KpiTile
        label="Cancellation rate"
        value={`${Math.round(kpis.cancellationRate * 100)}%`}
        hint={`${kpis.cancelled} cancelled of ${kpis.cancelled + kpis.arrivals} arrivals`}
      >
        <DeltaChip current={kpis.cancellationRate} previous={prev?.cancellationRate} label="prev" invert points />
      </KpiTile>
    </div>
  </Card>
)
