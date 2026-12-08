import type { ExpenseFormValues } from '@/lib/schemas'

/**
 * Income is stored negative (amount, original amount and BY_AMOUNT shares)
 * while the form shows it positive. A negative non-reimbursement expense is
 * treated as income.
 */
export function applyIncomeSigns(values: ExpenseFormValues): ExpenseFormValues {
  const income =
    values.kind === 'INCOME' ||
    (values.kind === 'EXPENSE' && values.amount < 0 && !values.isReimbursement)
  if (!income) return values
  return {
    ...values,
    kind: 'INCOME',
    amount: -Math.abs(values.amount),
    ...(values.originalAmount !== undefined && {
      originalAmount: -Math.abs(values.originalAmount),
    }),
    paidFor:
      values.splitMode === 'BY_AMOUNT'
        ? values.paidFor.map((p) => ({
            ...p,
            shares: -Math.abs(Number(p.shares)),
          }))
        : values.paidFor,
  }
}
