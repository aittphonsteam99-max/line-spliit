import type { ExpenseFormValues } from '@/lib/schemas'
import { applyIncomeSigns } from './income-signs'

const base = {
  expenseDate: new Date('2026-12-09T00:00:00.000Z'),
  title: 'คืนเงิน',
  category: 0,
  amount: 5000,
  paidBy: 'p1',
  paidFor: [
    { participant: 'p1', shares: 100 },
    { participant: 'p2', shares: 100 },
  ],
  splitMode: 'EVENLY',
  saveDefaultSplittingOptions: false,
  isReimbursement: false,
  kind: 'EXPENSE',
  documents: [],
  recurrenceRule: 'NONE',
  originalCurrency: '',
} as unknown as ExpenseFormValues

describe('applyIncomeSigns', () => {
  it('leaves a positive expense unchanged', () => {
    expect(applyIncomeSigns({ ...base })).toEqual(base)
  })

  it('stores income negative', () => {
    const r = applyIncomeSigns({ ...base, kind: 'INCOME', amount: 5000 })
    expect(r).toMatchObject({ kind: 'INCOME', amount: -5000 })
  })

  it('treats a negative expense as income', () => {
    const r = applyIncomeSigns({ ...base, amount: -5000 })
    expect(r).toMatchObject({ kind: 'INCOME', amount: -5000 })
  })

  it('normalises original amount and BY_AMOUNT shares of a negative expense', () => {
    const r = applyIncomeSigns({
      ...base,
      amount: -5000,
      originalAmount: -150,
      splitMode: 'BY_AMOUNT',
      paidFor: [
        { participant: 'p1', shares: -2000 },
        { participant: 'p2', shares: 3000 },
      ],
    })
    expect(r).toMatchObject({
      kind: 'INCOME',
      amount: -5000,
      originalAmount: -150,
      paidFor: [
        { participant: 'p1', shares: -2000 },
        { participant: 'p2', shares: -3000 },
      ],
    })
  })

  it('keeps a negative reimbursement an expense', () => {
    const r = applyIncomeSigns({
      ...base,
      amount: -5000,
      isReimbursement: true,
    })
    expect(r).toMatchObject({ kind: 'EXPENSE', amount: -5000 })
  })
})
