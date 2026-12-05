import { useMemo, useState, type ReactNode } from 'react'
import { Card, CardDescription, CardTitle } from '../ui/Card'
import { ExportButtons, FinanceNotice, SectionTitle, Stat } from '../finance/shared'
import { money, useFinanceLookups } from '../finance/financeHelpers'
import { BudgetVsActual } from './BudgetVsActual'
import { DeltaChip } from './ReportWidgets'
import { addDays, businessToday, diffDays, type DateRange } from '../../../lib/finance/dates'
import { revenueEarned, type RevenueBooking } from '../../../lib/finance/revenue'
import { previousRange, resolveKpiRange } from '../../../lib/finance/hotelKpis'
import {
  accountBalances,
  accumulatedDepreciation,
  assetsHeldAsOf,
  buildExpenseFigures,
  cashFlow,
  expensesIncurred,
  investmentSummary,
  profitAndLoss,
  statementPeriod,
  type ProfitAndLoss,
} from '../../../lib/finance/reporting'
import type { FinanceData } from '../../../lib/finance/types'
import {
  BUILTIN_OTHER_CHARGE_KINDS,
  type OtherChargeKind,
} from '../../../utils/bookings'
import { resolveOtherChargeKindLabel } from '../../data/otherChargeKinds'
import type { ExportSheet } from '../../../utils/reportExport'
import { cn } from '../../utils/cn'

interface Props {
  data: FinanceData
  revenueBookings: RevenueBooking[]
  range: DateRange | null
  rangeLabel: string
  guestRoomCount: number
  canEditBudget: boolean
}

interface StatementLine {
  section: string
  label: string
  amount: number | null
  emphasis?: boolean
  note?: string
  /** Text shown instead of a money amount (ratios). */
  display?: string
  /** Same line in the comparison period. */
  compare?: number | null
}

const pct = (part: number, whole: number): string =>
  Math.abs(whole) < 0.5 ? '—' : `${Math.round((part / whole) * 1000) / 10}%`

const otherRevenueLines = (
  section: string,
  otherByKind: Partial<Record<OtherChargeKind, number>>,
  otherTotal: number
): StatementLine[] => {
  const kinds = [
    ...BUILTIN_OTHER_CHARGE_KINDS,
    ...Object.keys(otherByKind).filter((kind) => !(BUILTIN_OTHER_CHARGE_KINDS as string[]).includes(kind)),
  ]
  const lines = kinds.flatMap((kind) => {
    const amount = otherByKind[kind] ?? 0
    if (amount <= 0) return []
    return [{ section, label: resolveOtherChargeKindLabel(kind), amount }]
  })
  if (lines.length > 0) return lines
  if (otherTotal > 0) return [{ section, label: 'Other booking extras', amount: otherTotal }]
  return []
}

const buildPnlLines = (pnl: ProfitAndLoss, categoryName: (id: string) => string): StatementLine[] => {
  const revenue = pnl.revenue.total
  return [
    { section: 'Revenue', label: 'Room revenue', amount: pnl.revenue.rooms },
    { section: 'Revenue', label: 'Food (booking extras)', amount: pnl.revenue.food },
    ...otherRevenueLines('Revenue', pnl.revenue.otherByKind, pnl.revenue.other),
    { section: 'Revenue', label: 'Total revenue', amount: revenue, emphasis: true },
    ...pnl.operatingByCategory.map((c) => ({
      section: 'Operating expenses',
      label: categoryName(c.key),
      amount: -c.amount,
      note: `${pct(c.amount, revenue)} of revenue`,
    })),
    { section: 'Operating expenses', label: 'Total operating expenses', amount: -pnl.operatingExpenses, emphasis: true, note: `${pct(pnl.operatingExpenses, revenue)} of revenue` },
    { section: 'Result', label: 'Operating result', amount: pnl.operatingResult, emphasis: true },
    { section: 'Result', label: 'Depreciation (configured assets only)', amount: -pnl.depreciation },
    { section: 'Result', label: 'Financing costs (interest, bank charges)', amount: -pnl.financingCosts },
    { section: 'Result', label: 'Result before tax (incomplete, see notes)', amount: pnl.resultBeforeTax, emphasis: true },
    { section: 'Key ratios', label: 'Operating margin', amount: null, display: pct(pnl.operatingResult, revenue) },
    { section: 'Key ratios', label: 'Margin before tax', amount: null, display: pct(pnl.resultBeforeTax, revenue) },
    { section: 'Key ratios', label: 'Room revenue share', amount: null, display: pct(pnl.revenue.rooms, revenue) },
    { section: 'Not in P&L', label: 'Capital asset purchases', amount: pnl.capitalSpend },
    { section: 'Not in P&L', label: 'Deposits & advances placed', amount: pnl.depositsPlaced },
  ]
}

export const FinancialStatementsReport = ({ data, revenueBookings, range, rangeLabel, guestRoomCount, canEditBudget }: Props) => {
  const lookups = useFinanceLookups(data)
  const today = businessToday()
  const period = useMemo(() => statementPeriod(range, today), [range, today])
  const asOf = period.to
  const periodLabel = !range || range.to > today ? `${rangeLabel}, up to ${asOf}` : rangeLabel
  const [includePending, setIncludePending] = useState(false)
  // The since-the-start position must reconcile with cash, so it always uses every recorded expense.
  const index = useMemo(() => buildExpenseFigures(data), [data])
  const pnlIndex = useMemo(() => buildExpenseFigures(data, { excludePendingApproval: !includePending }), [data, includePending])
  const pending = useMemo(() => expensesIncurred(data, index, period), [data, index, period])
  const pnl = useMemo(() => profitAndLoss(revenueBookings, data, pnlIndex, period, today), [revenueBookings, data, pnlIndex, period, today])
  const comparePeriod = useMemo(() => (range ? previousRange(period) : null), [range, period])
  const pnlPrev = useMemo(
    () => (comparePeriod ? profitAndLoss(revenueBookings, data, pnlIndex, comparePeriod, today) : null),
    [comparePeriod, revenueBookings, data, pnlIndex, today]
  )
  const cash = useMemo(() => cashFlow(revenueBookings, data, index, period), [revenueBookings, data, index, period])
  const balances = useMemo(() => accountBalances(revenueBookings, data, asOf), [revenueBookings, data, asOf])
  const cashPosition = useMemo(() => {
    const total = (day: string) => accountBalances(revenueBookings, data, day).reduce((s, b) => s + b.balance, 0)
    const opening = range ? total(addDays(period.from, -1)) : 0
    const closing = total(period.to)
    return { opening, closing, other: closing - opening - cash.netChange }
  }, [revenueBookings, data, range, period, cash.netChange])
  const breakEven = useMemo(() => {
    const kpiRange = range ? period : resolveKpiRange(revenueBookings, null, today)
    const days = Math.max(1, diffDays(kpiRange.from, kpiRange.to) + 1)
    const available = Math.max(1, guestRoomCount) * days
    const roomNights = revenueEarned(revenueBookings, kpiRange).roomNights
    const costs = pnl.operatingExpenses + pnl.depreciation + pnl.financingCosts
    const revenuePerNight = roomNights > 0 ? pnl.revenue.total / roomNights : 0
    const breakEvenNights = revenuePerNight > 0 ? costs / revenuePerNight : null
    return {
      available,
      roomNights,
      costs,
      revenuePerNight,
      actual: roomNights / available,
      target: breakEvenNights === null ? null : breakEvenNights / available,
      breakEvenNights,
    }
  }, [range, period, revenueBookings, today, guestRoomCount, pnl])
  const summary = useMemo(() => investmentSummary(revenueBookings, data, index, asOf), [revenueBookings, data, index, asOf])
  const rec = summary.position
  const assets = useMemo(() => {
    const held = assetsHeldAsOf(data.assets, index, asOf)
    const cost = held.reduce((s, a) => s + a.cost, 0)
    const dep = held.reduce((s, a) => s + accumulatedDepreciation(a, asOf), 0)
    return { cost, dep, count: held.length }
  }, [data.assets, index, asOf])
  const optional = (section: string, label: string, amount: number, note?: string): StatementLine[] =>
    Math.abs(amount) >= 0.5 ? [{ section, label, amount, note }] : []
  const isProfit = summary.profit >= 0

  // --- Investment summary (since the start) --------------------------------
  const capitalLines: StatementLine[] = [
    { section: 'Investment', label: 'Investment added', amount: summary.added },
    { section: 'Investment', label: 'Less: investment withdrawn', amount: -summary.withdrawn },
    { section: 'Investment', label: 'Net investment', amount: summary.netInvestment, emphasis: true },
    { section: 'Result', label: isProfit ? 'Add: profit to date (before tax)' : 'Less: loss to date (before tax)', amount: summary.profit },
    ...optional('Other items', 'Opening balances entered on accounts', rec.openingBalances),
    ...optional('Other items', 'Money kept on cancelled bookings', rec.cancelledKept, 'Not revenue until reviewed'),
    ...optional('Other items', 'Balance adjustments', rec.adjustments),
    ...optional('Other items', 'Assets entered without a recorded purchase', rec.assetsWithoutPurchase),
    ...optional('Other items', 'Capital purchases not matching the asset register', rec.capitalRegisterGap, 'Register cost − capital lines on expenses'),
    ...optional('Other items', 'Disposed / written-off assets (loss not recorded)', rec.disposedAssets),
    ...optional('Other items', 'Unpaid deposits (owed, not yet held)', rec.unpaidDeposits),
    ...optional('Other items', 'Not explained by the records', rec.unexplained, 'Check dates and entries'),
    { section: 'Closing capital', label: 'Closing capital (= total remaining)', amount: summary.closingCapital, emphasis: true },
  ]
  const costLines: StatementLine[] = [
    ...summary.costs.operatingByCategory.map((c) => ({ section: 'Operating costs', label: lookups.topCategoryName(c.key), amount: c.amount })),
    { section: 'Operating costs', label: 'Total operating costs', amount: summary.costs.operating, emphasis: true },
    { section: 'Finance costs', label: 'Interest & bank charges', amount: summary.costs.financing },
    { section: 'Capital assets', label: 'Fixed assets purchased (building, furniture, equipment…)', amount: summary.costs.capitalPurchases },
    { section: 'Total', label: 'Total costs', amount: summary.costs.total, emphasis: true },
    { section: 'Not a cost', label: 'Deposits & advances placed (refundable)', amount: summary.depositsPlaced, note: 'Held as an asset until refunded or used' },
    { section: 'Payment status (all expenses recorded)', label: 'Paid', amount: summary.expensesPaid },
    { section: 'Payment status (all expenses recorded)', label: 'Still owed', amount: summary.expensesOwed },
  ]
  const profitLines: StatementLine[] = [
    { section: 'Income', label: 'Room revenue', amount: summary.revenue.rooms },
    { section: 'Income', label: 'Food (booking extras)', amount: summary.revenue.food },
    ...otherRevenueLines('Income', summary.revenue.otherByKind, summary.revenue.other),
    { section: 'Income', label: 'Total revenue', amount: summary.revenue.total, emphasis: true },
    { section: 'Expenses', label: 'Less: operating costs', amount: -summary.costs.operating },
    { section: 'Expenses', label: 'Less: depreciation (wear of fixed assets)', amount: -summary.depreciation },
    { section: 'Expenses', label: 'Less: interest & bank charges', amount: -summary.costs.financing },
    { section: 'Result', label: isProfit ? 'Profit before tax' : 'Loss before tax', amount: summary.profit, emphasis: true },
  ]
  const remainingLines: StatementLine[] = [
    ...balances.map((b) => ({ section: 'The business has', label: `Cash & bank: ${b.name}`, amount: b.balance })),
    { section: 'The business has', label: `Fixed assets at cost (${assets.count})`, amount: assets.cost },
    { section: 'The business has', label: 'Less: accumulated depreciation', amount: -assets.dep },
    { section: 'The business has', label: 'Deposits & advances held by others', amount: rec.depositsHeld, note: 'Current figure' },
    { section: 'The business has', label: 'Guest balances still to collect', amount: rec.receivables },
    { section: 'The business has', label: 'Total the business has', amount: rec.has, emphasis: true },
    { section: 'Less: the business owes', label: 'Owed to suppliers', amount: -rec.payables, note: 'Current figure' },
    { section: 'Less: the business owes', label: 'Owed to employees (reimbursements)', amount: -rec.staffOwed, note: 'Current figure' },
    { section: 'Less: the business owes', label: 'Guest advance payments for future stays', amount: -rec.guestAdvances },
    { section: 'Less: the business owes', label: 'Total owed', amount: -rec.owes, emphasis: true },
    { section: 'Total remaining', label: 'Total remaining (net assets)', amount: rec.netWorth, emphasis: true },
  ]

  // --- Selected period ------------------------------------------------------
  const pnlLines: StatementLine[] = useMemo(() => {
    const current = buildPnlLines(pnl, lookups.topCategoryName)
    if (!pnlPrev) return current
    const prev = new Map(
      buildPnlLines(pnlPrev, lookups.topCategoryName)
        .filter((l) => l.amount !== null)
        .map((l) => [`${l.section}|${l.label}`, l.amount])
    )
    return current.map((l) => (l.amount === null ? l : { ...l, compare: prev.get(`${l.section}|${l.label}`) ?? 0 }))
  }, [pnl, pnlPrev, lookups])
  const pnlNotes = [
    ...pnl.notes,
    ...(!includePending && pending.pendingApprovalCount > 0
      ? [`${pending.pendingApprovalCount} expense(s) pending approval (${money(pending.pendingApprovalAmount)}) are excluded.`]
      : []),
  ]
  const cashLines: StatementLine[] = [
    ...(range ? [{ section: 'Cash position', label: `Opening cash & bank (${addDays(period.from, -1)})`, amount: cashPosition.opening }] : []),
    ...cash.operating.lines.map((l) => ({ section: 'Operating activities', label: l.label, amount: l.amount })),
    { section: 'Operating activities', label: 'Net cash from operations', amount: cash.operating.net, emphasis: true },
    ...cash.investing.lines.map((l) => ({ section: 'Investing activities', label: l.label, amount: l.amount })),
    { section: 'Investing activities', label: 'Net cash from investing', amount: cash.investing.net, emphasis: true },
    ...cash.financing.lines.map((l) => ({ section: 'Financing activities', label: l.label, amount: l.amount })),
    { section: 'Financing activities', label: 'Net cash from financing', amount: cash.financing.net, emphasis: true },
    { section: 'Other', label: 'Balance adjustments', amount: cash.adjustments },
    { section: 'Other', label: 'Net change in cash', amount: cash.netChange, emphasis: true },
    { section: 'Other', label: 'Transfers between accounts (excluded)', amount: cash.transfersExcluded, note: 'Moves money between accounts; no net effect' },
    ...(Math.abs(cashPosition.other) >= 0.5
      ? [{ section: 'Closing', label: 'Opening balances of accounts opened in the period', amount: cashPosition.other, note: 'Not a cash flow' }]
      : []),
    { section: 'Closing', label: `Closing cash & bank (${period.to})`, amount: cashPosition.closing, emphasis: true },
  ]

  const columns = [
    { header: 'Section', value: (l: StatementLine) => l.section, width: 24 },
    { header: 'Line', value: (l: StatementLine) => l.label, width: 54 },
    { header: 'Amount (BDT)', value: (l: StatementLine) => (l.amount === null ? l.display ?? '' : Math.round(l.amount * 100) / 100) },
    { header: 'Previous period (BDT)', value: (l: StatementLine) => (l.compare === undefined || l.compare === null ? '' : Math.round(l.compare * 100) / 100) },
    { header: 'Note', value: (l: StatementLine) => l.note ?? '', width: 30 },
  ]
  const prefixed = (statement: string, lines: StatementLine[]) => lines.map((l) => ({ ...l, section: `${statement} · ${l.section}` }))
  const sheets: ExportSheet<StatementLine>[] = [
    {
      name: `Investment summary ${asOf}`,
      columns,
      rows: [
        ...prefixed('Capital account', capitalLines),
        ...prefixed('Total costs', costLines),
        ...prefixed('Profit or loss', profitLines),
        ...prefixed('What remains', remainingLines),
      ],
    },
    { name: 'Profit and loss', columns, rows: [...pnlLines, ...pnlNotes.map((n) => ({ section: 'Notes', label: n, amount: null }))] },
    { name: 'Cash flow', columns, rows: cashLines },
  ]

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Financial statements"
        description={`Investment summary since the start, up to ${asOf} · period statements: ${periodLabel}`}
        actions={<ExportButtons options={{ title: 'Financial statements', filenameBase: 'cherekh-financial-statements', period: periodLabel }} sheets={sheets} />}
      />
      <FinanceNotice title="These statements are management figures, not audited accounts" tone="sky">
        Revenue comes from room bookings and walk-in food bills, inventory is expensed when bought, and income tax isn’t calculated, so the bottom line is shown as
        profit or loss before tax.
      </FinanceNotice>

      <Card padded={false} className="p-6 space-y-5">
        <div>
          <CardTitle>Investment summary</CardTitle>
          <CardDescription>Everything since the business started, up to {asOf}. Does not change with the period filter.</CardDescription>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Total investment" value={money(summary.netInvestment)} hint={`Added ${money(summary.added)} · withdrawn ${money(summary.withdrawn)}`} />
          <Stat
            label="Total costs"
            value={money(summary.costs.total)}
            hint={`Operating ${money(summary.costs.operating)} · fixed assets ${money(summary.costs.capitalPurchases)}`}
          />
          <Stat label="Total remaining" value={money(rec.netWorth)} hint={`Cash ${money(rec.cash)} · fixed assets ${money(rec.fixedAssets)}`} />
          <Stat
            label={isProfit ? 'Profit (before tax)' : 'Loss (before tax)'}
            value={money(summary.profit)}
            tone={isProfit ? 'good' : 'bad'}
            hint={`Revenue ${money(summary.revenue.total)} − costs & depreciation`}
          />
        </div>
        <p className="text-sm text-stone-600 rounded-xl bg-stone-50 px-3 py-2">
          Net investment <strong>{money(summary.netInvestment)}</strong> {isProfit ? '+ profit' : '− loss'} <strong>{money(Math.abs(summary.profit))}</strong>
          {Math.abs(summary.otherItems) >= 0.5 && (
            <>
              {' '}
              {summary.otherItems < 0 ? '−' : '+'} other items <strong>{money(Math.abs(summary.otherItems))}</strong>
            </>
          )}{' '}
          = total remaining <strong>{money(rec.netWorth)}</strong>. Fixed assets are part of what remains, not money lost: only their yearly depreciation counts against profit.
        </p>
        {Math.abs(rec.unexplained) >= 1 && (
          <FinanceNotice title={`${money(rec.unexplained)} isn’t explained by the records`} tone="amber">
            Usually an expense or payment dated after today, a payment recorded before an account’s opening date, or an expense paid more than its total.
          </FinanceNotice>
        )}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <Statement title="1. Capital account" description="What was invested and how it stands today" lines={capitalLines} />
          <Statement title="2. Total costs" description="Everything the business has spent or owes for" lines={costLines} />
          <Statement title="3. Profit or loss" description="Income minus the costs that belong to it" lines={profitLines} />
          <Statement
            title="4. Simplified position"
            description="What the business has minus what it owes. A management summary, not a formal balance sheet."
            lines={remainingLines}
          />
        </div>
      </Card>

      {pending.pendingApprovalCount > 0 && (
        <FinanceNotice title={`${pending.pendingApprovalCount} expense(s) pending approval (${money(pending.pendingApprovalAmount)}) in this period`} tone="amber">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {includePending
                ? 'They are included in the profit & loss, budget and break-even below.'
                : 'They are left out of the profit & loss, budget and break-even below until approved.'}{' '}
              Cash flow and the investment summary always include them.
            </span>
            <button
              type="button"
              onClick={() => setIncludePending((v) => !v)}
              className="shrink-0 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50"
            >
              {includePending ? 'Exclude pending' : 'Include pending'}
            </button>
          </div>
        </FinanceNotice>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Statement
          title="Profit & loss"
          description={`Accrual basis · ${periodLabel}`}
          lines={pnlLines}
          compareLabel={comparePeriod ? `${comparePeriod.from} – ${comparePeriod.to}` : undefined}
        >
          <ul className="mt-4 space-y-1 text-xs text-stone-500 list-disc pl-4">
            {pnlNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Statement>
        <Statement title="Cash flow" description={`Money actually received and paid · ${periodLabel}`} lines={cashLines} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card padded={false} className="p-6">
          <CardTitle>Break-even</CardTitle>
          <CardDescription className="mb-4">
            Occupancy needed to cover operating costs, depreciation and financing at the period’s average revenue per occupied room night.
          </CardDescription>
          {breakEven.target === null ? (
            <p className="text-sm text-stone-500 rounded-xl bg-stone-50 px-3 py-6 text-center">No occupied room nights in this period yet.</p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Break-even occupancy" value={`${Math.round(breakEven.target * 100)}%`} hint={`${Math.ceil(breakEven.breakEvenNights ?? 0)} room nights`} />
                <Stat
                  label="Actual occupancy"
                  value={`${Math.round(breakEven.actual * 100)}%`}
                  tone={breakEven.actual >= breakEven.target ? 'good' : 'bad'}
                  hint={`${breakEven.roomNights} of ${breakEven.available} room nights`}
                />
              </div>
              <div className="relative h-3 rounded-full bg-stone-100 overflow-hidden">
                <div
                  className={cn('absolute inset-y-0 left-0 rounded-full', breakEven.actual >= breakEven.target ? 'bg-forest-600' : 'bg-amber-500')}
                  style={{ width: `${Math.min(100, breakEven.actual * 100)}%` }}
                />
                <div className="absolute inset-y-0 w-0.5 bg-red-600" style={{ left: `${Math.min(100, breakEven.target * 100)}%` }} title="Break-even" />
              </div>
              <p className="text-xs text-stone-500">
                Costs {money(breakEven.costs)} ÷ revenue per occupied room night {money(breakEven.revenuePerNight)}.
                {breakEven.target > 1 && ' Break-even is above 100%: at current prices the costs cannot be covered by rooms alone.'}
              </p>
            </div>
          )}
        </Card>
        <BudgetVsActual
          period={period}
          pnl={pnl}
          actualOccupancy={breakEven.actual}
          categories={data.categories}
          categoryName={lookups.topCategoryName}
          canEdit={canEditBudget}
        />
      </div>
    </div>
  )
}

const Statement = ({
  title,
  description,
  lines,
  compareLabel,
  children,
}: {
  title: string
  description: string
  lines: StatementLine[]
  compareLabel?: string
  children?: ReactNode
}) => {
  const sections = [...new Set(lines.map((l) => l.section))]
  const showCompare = !!compareLabel && lines.some((l) => l.compare !== undefined)
  return (
    <Card padded={false} className="p-6">
      <CardTitle>{title}</CardTitle>
      <CardDescription className="mb-4">{description}</CardDescription>
      {showCompare && (
        <div className="flex justify-end gap-3 text-[11px] uppercase tracking-wide text-stone-400 mb-1">
          <span className="w-28 text-right">This period</span>
          <span className="w-28 text-right" title={compareLabel}>
            Previous
          </span>
        </div>
      )}
      <div className="space-y-4">
        {sections.map((section) => (
          <div key={section}>
            <p className="text-[11px] uppercase tracking-wide text-stone-500 font-medium mb-1">{section}</p>
            <table className="w-full text-sm">
              <tbody>
                {lines
                  .filter((l) => l.section === section)
                  .map((l, i) => (
                    <tr key={`${l.label}-${i}`} className={cn(l.emphasis && 'border-t border-stone-200 font-medium text-forest-700')}>
                      <td className="py-1 pr-3">
                        {l.label}
                        {l.note && <span className="ml-1 text-[11px] text-stone-400">({l.note})</span>}
                      </td>
                      <td className={cn('py-1 text-right tabular-nums whitespace-nowrap', showCompare && 'w-28', (l.amount ?? 0) < 0 && 'text-red-700')}>
                        {l.amount === null ? l.display ?? '' : money(l.amount)}
                      </td>
                      {showCompare && (
                        <td className="py-1 pl-3 w-28 text-right tabular-nums whitespace-nowrap text-stone-500">
                          {l.compare === undefined || l.compare === null ? (
                            ''
                          ) : (
                            <span className="inline-flex flex-col items-end">
                              {money(l.compare)}
                              {l.emphasis && <DeltaChip current={l.amount ?? 0} previous={l.compare} label="" />}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      {children}
    </Card>
  )
}
