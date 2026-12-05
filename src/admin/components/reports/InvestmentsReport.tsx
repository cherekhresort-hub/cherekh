import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '../ui/Badge'
import { EmptyRow, ExportButtons, FinanceNotice, SectionTitle, Stat, TableShell, Td, Th } from '../finance/shared'
import { formatDay, money } from '../finance/financeHelpers'
import { LEDGER_KIND_LABELS, finMethodLabel } from '../../../lib/finance/classification'
import { addDays, addMonths, businessToday, diffDays, type DateRange } from '../../../lib/finance/dates'
import { EARNING_STATUSES, type RevenueBooking } from '../../../lib/finance/revenue'
import {
  buildExpenseFigures,
  capitalEntries,
  capitalTotals,
  investmentSummary,
  profitAndLoss,
  type CapitalEntryRow,
} from '../../../lib/finance/reporting'
import type { FinanceData } from '../../../lib/finance/types'
import type { ExportColumn, ExportSheet } from '../../../utils/reportExport'

interface Props {
  data: FinanceData
  revenueBookings: RevenueBooking[]
  range: DateRange | null
  rangeLabel: string
}

interface SummaryLine {
  label: string
  amount: number | string
}

const formatMonths = (months: number): string => {
  if (months < 1) return 'under a month'
  const years = Math.floor(months / 12)
  const rest = Math.round(months % 12)
  if (years === 0) return `${Math.round(months)} month${Math.round(months) === 1 ? '' : 's'}`
  return `${years} yr${years === 1 ? '' : 's'}${rest ? ` ${rest} mo` : ''}`
}

export const InvestmentsReport = ({ data, revenueBookings, range, rangeLabel }: Props) => {
  const today = businessToday()
  const asOf = range && range.to < today ? range.to : today
  const period = useMemo(() => capitalTotals(data.ledger, range), [data.ledger, range])
  const toDate = useMemo(() => capitalTotals(data.ledger, { from: '0000-01-01', to: asOf }), [data.ledger, asOf])
  const rows = useMemo(() => capitalEntries(data.ledger, range), [data.ledger, range])
  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? id

  const returns = useMemo(() => {
    const index = buildExpenseFigures(data)
    const summary = investmentSummary(revenueBookings, data, index, asOf)
    // Trailing window: the last 12 months, or since revenue started if that is more recent.
    const firstRevenueDay = revenueBookings
      .filter((b) => EARNING_STATUSES.includes(b.status) && b.revenueDays.length > 0)
      .reduce<string | null>((min, b) => (min === null || b.revenueDays[0] < min ? b.revenueDays[0] : min), null)
    const yearAgo = addDays(addMonths(asOf, -12), 1)
    const from = firstRevenueDay && firstRevenueDay > yearAgo ? firstRevenueDay : yearAgo
    const months = Math.max(1, (diffDays(from, asOf) + 1) / 30.4375)
    const trailing = firstRevenueDay && firstRevenueDay <= asOf ? profitAndLoss(revenueBookings, data, index, { from, to: asOf }, today) : null
    const monthlyProfit = trailing ? trailing.resultBeforeTax / months : null
    const net = summary.netInvestment
    const roi = net > 0 ? summary.profit / net : null
    const toRecover = net - summary.profit
    const paybackMonths = toRecover <= 0 ? 0 : monthlyProfit && monthlyProfit > 0 ? toRecover / monthlyProfit : null
    return { profit: summary.profit, net, roi, monthlyProfit, months, from, toRecover, paybackMonths }
  }, [data, revenueBookings, asOf, today])

  const roiText = returns.roi === null ? '—' : `${Math.round(returns.roi * 1000) / 10}%`
  const paybackText =
    returns.net <= 0
      ? '—'
      : returns.paybackMonths === 0
        ? 'Recovered'
        : returns.paybackMonths === null
          ? 'Not on track'
          : formatMonths(returns.paybackMonths)

  const summaryLines: SummaryLine[] = [
    { label: `Investment added (${rangeLabel})`, amount: period.added },
    { label: `Investment withdrawn (${rangeLabel})`, amount: -period.withdrawn },
    { label: `Net investment (${rangeLabel})`, amount: period.net },
    { label: `Total invested as of ${asOf}`, amount: toDate.net },
    { label: `Profit before tax to date`, amount: Math.round(returns.profit) },
    { label: 'Return on investment to date', amount: roiText },
    { label: `Average monthly profit (since ${returns.from})`, amount: returns.monthlyProfit === null ? '' : Math.round(returns.monthlyProfit) },
    { label: 'Still to recover', amount: Math.max(0, Math.round(returns.toRecover)) },
    { label: 'Estimated payback', amount: paybackText },
  ]
  const summaryColumns: ExportColumn<SummaryLine>[] = [
    { header: 'Line', value: (l) => l.label, width: 44 },
    { header: 'Amount (BDT)', value: (l) => l.amount },
  ]
  const entryColumns: ExportColumn<CapitalEntryRow>[] = [
    { header: 'Date', value: (r) => r.entry.entryDate },
    { header: 'Type', value: (r) => LEDGER_KIND_LABELS[r.entry.kind] },
    { header: 'Amount (BDT)', value: (r) => (r.entry.kind === 'capital_withdrawal' ? -r.entry.amount : r.entry.amount), total: true },
    { header: 'Account', value: (r) => accountName(r.entry.accountId) },
    { header: 'Invested by / paid to', value: (r) => r.entry.counterparty ?? '' },
    { header: 'Method', value: (r) => finMethodLabel(r.entry.method) },
    { header: 'Reference', value: (r) => r.entry.reference ?? '' },
    { header: 'Reversed', value: (r) => (r.reversed ? 'yes' : '') },
    { header: 'Notes', value: (r) => r.entry.notes ?? '', width: 30 },
  ]
  const sheets: [ExportSheet<SummaryLine>, ExportSheet<CapitalEntryRow>] = [
    { name: 'Summary', columns: summaryColumns, rows: summaryLines },
    { name: 'Entries', columns: entryColumns, rows },
  ]

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Investment"
        description={`${rangeLabel} · total as of ${asOf}`}
        actions={<ExportButtons options={{ title: 'Investment report', filenameBase: 'cherekh-investment', period: rangeLabel }} sheets={sheets} />}
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Added" value={money(period.added)} hint={rangeLabel} />
        <Stat label="Withdrawn" value={money(period.withdrawn)} hint={rangeLabel} tone={period.withdrawn > 0 ? 'bad' : 'muted'} />
        <Stat label="Net in period" value={money(period.net)} />
        <Stat label="Total invested" value={money(toDate.net)} hint={`As of ${asOf}`} />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat
          label="Return on investment"
          value={roiText}
          tone={returns.roi === null ? 'muted' : returns.roi >= 0 ? 'good' : 'bad'}
          hint={`Profit to date ${money(returns.profit)} ÷ net investment`}
        />
        <Stat
          label="Avg monthly profit"
          value={returns.monthlyProfit === null ? '—' : money(returns.monthlyProfit)}
          tone={returns.monthlyProfit === null ? 'muted' : returns.monthlyProfit >= 0 ? 'good' : 'bad'}
          hint={returns.monthlyProfit === null ? 'No revenue yet' : `Before tax, since ${formatDay(returns.from)}`}
        />
        <Stat label="Still to recover" value={money(Math.max(0, returns.toRecover))} hint="Net investment − profit to date" />
        <Stat
          label="Estimated payback"
          value={paybackText}
          tone={returns.paybackMonths === null && returns.net > 0 ? 'bad' : 'muted'}
          hint={
            returns.paybackMonths === null && returns.net > 0
              ? 'Average monthly profit is not positive'
              : returns.paybackMonths
                ? 'At the recent average monthly profit'
                : undefined
          }
        />
      </div>
      <FinanceNotice tone="sky" title="Investment is capital, not income">
        It never appears in revenue or the profit & loss; it shows under financing in the cash flow. Reversed entries are crossed out and their reversals are counted on the reversal date.
        Record new money on the <Link to="/admin/investments" className="underline">Investment page</Link>.
      </FinanceNotice>
      <TableShell>
        <thead>
          <tr>
            <Th>Date</Th>
            <Th>Entry</Th>
            <Th className="hidden md:table-cell">Account</Th>
            <Th right>Amount</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {rows.length === 0 ? (
            <EmptyRow colSpan={4}>No investment entries in this period.</EmptyRow>
          ) : (
            rows.map(({ entry: e, reversed }) => (
              <tr key={e.id} className={reversed ? 'bg-stone-50/70' : undefined}>
                <Td className="whitespace-nowrap">{formatDay(e.entryDate)}</Td>
                <Td>
                  <span className={reversed ? 'line-through text-stone-500' : 'text-stone-800'}>
                    {LEDGER_KIND_LABELS[e.kind]}
                    {e.counterparty && <span className="text-stone-500"> · {e.counterparty}</span>}
                  </span>
                  {reversed && (
                    <Badge tone="neutral" className="ml-2">
                      Reversed
                    </Badge>
                  )}
                  {e.reference && <p className="text-xs text-stone-500">Ref {e.reference}</p>}
                </Td>
                <Td className="hidden md:table-cell text-stone-600">{accountName(e.accountId)}</Td>
                <Td right className={e.kind === 'owner_contribution' ? 'text-forest-700' : 'text-red-700'}>
                  {e.kind === 'owner_contribution' ? '+' : '−'}
                  {money(e.amount)}
                </Td>
              </tr>
            ))
          )}
        </tbody>
      </TableShell>
    </div>
  )
}
