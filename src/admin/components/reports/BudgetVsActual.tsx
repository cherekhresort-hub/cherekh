import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil } from 'lucide-react'
import { Card, CardDescription, CardTitle } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { Field, Input, Select } from '../ui/Input'
import { useToast } from '../ui/Toast'
import { FinanceNotice } from '../finance/shared'
import { money } from '../finance/financeHelpers'
import { FINANCE_CHANGED_EVENT, loadBudgets, saveMonthBudget } from '../../../lib/finance/financeDb'
import { BUDGET_OCCUPANCY_KEY, BUDGET_REVENUE_KEY, budgetForRange, monthsInRange } from '../../../lib/finance/budget'
import { PNL_OPERATING_CLASSES } from '../../../lib/finance/classification'
import type { DateRange } from '../../../lib/finance/dates'
import type { ProfitAndLoss } from '../../../lib/finance/reporting'
import type { FinBudget, FinCategory } from '../../../lib/finance/types'
import { cn } from '../../utils/cn'

interface Props {
  period: DateRange
  pnl: ProfitAndLoss
  actualOccupancy: number
  categories: FinCategory[]
  categoryName: (id: string) => string
  canEdit: boolean
}

interface Row {
  key: string
  label: string
  budget: number | null
  actual: number
  /** Higher actual is good (revenue, result, occupancy). */
  higherIsBetter: boolean
  percent?: boolean
  emphasis?: boolean
}

const monthLabel = (month: string) =>
  new Date(`${month}-01T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

export const BudgetVsActual = ({ period, pnl, actualOccupancy, categories, categoryName, canEdit }: Props) => {
  const [budgets, setBudgets] = useState<FinBudget[]>([])
  const [available, setAvailable] = useState(true)
  const [editing, setEditing] = useState(false)

  const reload = useCallback(async () => {
    try {
      const result = await loadBudgets()
      setBudgets(result.budgets)
      setAvailable(result.available)
    } catch {
      setAvailable(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    const onChange = () => void reload()
    window.addEventListener(FINANCE_CHANGED_EVENT, onChange)
    return () => window.removeEventListener(FINANCE_CHANGED_EVENT, onChange)
  }, [reload])

  const costCategories = useMemo(
    () => categories.filter((c) => !c.parentId && PNL_OPERATING_CLASSES.includes(c.classification)).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  )
  const target = useMemo(() => budgetForRange(budgets, period), [budgets, period])
  const actualByCategory = useMemo(() => new Map(pnl.operatingByCategory.map((c) => [c.key, c.amount])), [pnl.operatingByCategory])

  const rows = useMemo<Row[]>(() => {
    const has = (key: string) => target.amounts.has(key)
    const costKeys = [
      ...new Set([
        ...costCategories.map((c) => c.id).filter((id) => has(id) || (actualByCategory.get(id) ?? 0) > 0),
        ...pnl.operatingByCategory.map((c) => c.key),
      ]),
    ]
    const costBudgetTotal = costKeys.reduce((s, k) => s + (target.amounts.get(k) ?? 0), 0)
    const anyCostBudget = costKeys.some(has)
    const revenueBudget = target.amounts.get(BUDGET_REVENUE_KEY) ?? null
    return [
      { key: 'revenue', label: 'Total revenue', budget: revenueBudget, actual: pnl.revenue.total, higherIsBetter: true, emphasis: true },
      {
        key: 'occupancy',
        label: 'Occupancy',
        budget: target.occupancy,
        actual: actualOccupancy,
        higherIsBetter: true,
        percent: true,
      },
      ...costKeys.map((key) => ({
        key,
        label: categoryName(key),
        budget: has(key) ? target.amounts.get(key)! : null,
        actual: actualByCategory.get(key) ?? 0,
        higherIsBetter: false,
      })),
      {
        key: 'costs',
        label: 'Total operating costs',
        budget: anyCostBudget ? costBudgetTotal : null,
        actual: pnl.operatingExpenses,
        higherIsBetter: false,
        emphasis: true,
      },
      {
        key: 'result',
        label: 'Operating result',
        budget: revenueBudget !== null || anyCostBudget ? (revenueBudget ?? 0) - costBudgetTotal : null,
        actual: pnl.operatingResult,
        higherIsBetter: true,
        emphasis: true,
      },
    ]
  }, [target, costCategories, actualByCategory, pnl, actualOccupancy, categoryName])

  const months = monthsInRange(period)
  const hasAnyBudget = target.monthsWithBudget.length > 0

  return (
    <Card padded={false} className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <CardTitle>Budget vs actual</CardTitle>
          <CardDescription>
            Monthly targets, pro-rated by day for partial months
            {hasAnyBudget ? ` · budgets set for ${target.monthsWithBudget.length} of ${months.length} month${months.length === 1 ? '' : 's'}` : ''}
          </CardDescription>
        </div>
        {canEdit && available && (
          <Button variant="outline" size="sm" leftIcon={<Pencil className="w-3.5 h-3.5" />} onClick={() => setEditing(true)}>
            Set budget
          </Button>
        )}
      </div>

      {!available ? (
        <FinanceNotice title="Budgets aren't set up yet" tone="sky">
          Apply migration 072_finance_budgets.sql in Supabase to start setting monthly budgets.
        </FinanceNotice>
      ) : !hasAnyBudget ? (
        <div className="rounded-xl bg-cream/60 border border-dashed border-stone-200 px-4 py-8 text-center">
          <p className="text-sm text-stone-600">No budget set for this period.</p>
          {canEdit && <p className="text-xs text-stone-500 mt-1">Use “Set budget” to add revenue, occupancy and cost targets per month.</p>}
        </div>
      ) : (
        <div className="overflow-x-auto -mx-2">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-stone-500">
                <th className="px-2 py-2 font-medium">Line</th>
                <th className="px-2 py-2 font-medium text-right">Budget</th>
                <th className="px-2 py-2 font-medium text-right">Actual</th>
                <th className="px-2 py-2 font-medium text-right">Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((r) => {
                const variance = r.budget === null ? null : r.actual - r.budget
                const good = variance === null || Math.abs(variance) < 0.005 ? null : r.higherIsBetter ? variance > 0 : variance < 0
                const fmt = (v: number) => (r.percent ? `${Math.round(v * 100)}%` : money(v))
                return (
                  <tr key={r.key} className={cn(r.emphasis && 'font-medium text-forest-700')}>
                    <td className="px-2 py-2">{r.label}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-stone-600">{r.budget === null ? '—' : fmt(r.budget)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{fmt(r.actual)}</td>
                    <td
                      className={cn(
                        'px-2 py-2 text-right tabular-nums',
                        good === true && 'text-forest-700',
                        good === false && 'text-red-700',
                        good === null && 'text-stone-400'
                      )}
                    >
                      {variance === null
                        ? '—'
                        : r.percent
                          ? `${variance > 0 ? '+' : ''}${Math.round(variance * 1000) / 10} pts`
                          : `${variance > 0 ? '+' : ''}${money(variance)}`}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <BudgetModal
          months={months}
          budgets={budgets}
          costCategories={costCategories}
          categoryName={categoryName}
          onClose={() => setEditing(false)}
        />
      )}
    </Card>
  )
}

const BudgetModal = ({
  months,
  budgets,
  costCategories,
  categoryName,
  onClose,
}: {
  months: string[]
  budgets: FinBudget[]
  costCategories: FinCategory[]
  categoryName: (id: string) => string
  onClose: () => void
}) => {
  const toast = useToast()
  const [month, setMonth] = useState(months[0])
  const [saving, setSaving] = useState(false)
  const keys = useMemo(() => [BUDGET_REVENUE_KEY, BUDGET_OCCUPANCY_KEY, ...costCategories.map((c) => c.id)], [costCategories])
  const valuesFor = useCallback(
    (m: string) => Object.fromEntries(keys.map((k) => [k, budgets.find((b) => b.month === m && b.lineKey === k)?.amount?.toString() ?? ''])),
    [budgets, keys]
  )
  const [values, setValues] = useState<Record<string, string>>(() => valuesFor(months[0]))

  useEffect(() => {
    setValues(valuesFor(month))
  }, [month, valuesFor])

  const set = (key: string, value: string) => setValues((prev) => ({ ...prev, [key]: value }))
  const costTotal = costCategories.reduce((s, c) => s + (Number(values[c.id]) || 0), 0)

  const save = async () => {
    const occ = values[BUDGET_OCCUPANCY_KEY]
    if (occ !== '' && (Number(occ) < 0 || Number(occ) > 100)) {
      toast.error('Occupancy must be between 0 and 100%')
      return
    }
    setSaving(true)
    try {
      await saveMonthBudget(
        month,
        Object.fromEntries(keys.map((k) => [k, values[k] === '' || !Number.isFinite(Number(values[k])) ? null : Number(values[k])]))
      )
      toast.success('Budget saved', monthLabel(month))
      onClose()
    } catch (err) {
      toast.error('Failed to save budget', err instanceof Error ? err.message : undefined)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Set monthly budget"
      description="Leave a field empty to remove that target."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-stone-600">
            Planned result{' '}
            <span className="font-semibold text-forest-700 tabular-nums">{money((Number(values[BUDGET_REVENUE_KEY]) || 0) - costTotal)}</span>
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} loading={saving}>
              Save budget
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {months.length > 1 && (
          <Field label="Month">
            <Select value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Revenue target (BDT)">
            <Input type="number" min="0" step="1" inputMode="decimal" value={values[BUDGET_REVENUE_KEY]} onChange={(e) => set(BUDGET_REVENUE_KEY, e.target.value)} />
          </Field>
          <Field label="Occupancy target (%)">
            <Input type="number" min="0" max="100" step="1" inputMode="decimal" value={values[BUDGET_OCCUPANCY_KEY]} onChange={(e) => set(BUDGET_OCCUPANCY_KEY, e.target.value)} />
          </Field>
        </div>
        <div>
          <p className="text-xs font-medium text-stone-600 mb-2">Operating cost budget by category (BDT)</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {costCategories.map((c) => (
              <Field key={c.id} label={categoryName(c.id)}>
                <Input type="number" min="0" step="1" inputMode="decimal" value={values[c.id]} onChange={(e) => set(c.id, e.target.value)} />
              </Field>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
