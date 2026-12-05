import { addDays, addMonths, diffDays, type DateRange } from './dates'
import type { FinBudget } from './types'

export const BUDGET_REVENUE_KEY = 'revenue'
export const BUDGET_OCCUPANCY_KEY = 'occupancy'

export interface RangeBudget {
  /** Pro-rated money budgets by line key (revenue + category ids). */
  amounts: Map<string, number>
  /** Day-weighted occupancy target (0–1), or null when none is set. */
  occupancy: number | null
  /** Months in the range that have at least one budget line. */
  monthsWithBudget: string[]
}

const monthStart = (month: string) => `${month}-01`
const monthEnd = (month: string) => addDays(addMonths(monthStart(month), 1), -1)

/** Months (YYYY-MM) overlapping a range. */
export const monthsInRange = (range: DateRange): string[] => {
  const months: string[] = []
  for (let cursor = monthStart(range.from.slice(0, 7)); cursor <= range.to; cursor = addMonths(cursor, 1)) {
    months.push(cursor.slice(0, 7))
  }
  return months
}

/** Budgets for a range: each month's amount scaled by how many of its days fall inside the range. */
export const budgetForRange = (budgets: FinBudget[], range: DateRange): RangeBudget => {
  const amounts = new Map<string, number>()
  const byMonth = new Map<string, FinBudget[]>()
  budgets.forEach((b) => {
    const list = byMonth.get(b.month) ?? []
    list.push(b)
    byMonth.set(b.month, list)
  })

  let occWeighted = 0
  let occDays = 0
  const monthsWithBudget: string[] = []
  monthsInRange(range).forEach((month) => {
    const lines = byMonth.get(month)
    if (!lines || lines.length === 0) return
    monthsWithBudget.push(month)
    const start = monthStart(month) > range.from ? monthStart(month) : range.from
    const end = monthEnd(month) < range.to ? monthEnd(month) : range.to
    const overlap = diffDays(start, end) + 1
    const monthDays = diffDays(monthStart(month), monthEnd(month)) + 1
    const share = Math.max(0, overlap) / monthDays
    lines.forEach((line) => {
      if (line.lineKey === BUDGET_OCCUPANCY_KEY) {
        occWeighted += (line.amount / 100) * overlap
        occDays += overlap
        return
      }
      amounts.set(line.lineKey, (amounts.get(line.lineKey) ?? 0) + line.amount * share)
    })
  })

  return { amounts, occupancy: occDays > 0 ? occWeighted / occDays : null, monthsWithBudget }
}
