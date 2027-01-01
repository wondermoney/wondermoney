import { classifyOfflineAccountCreateFailure } from '@/features/accounts/use-create-offline-account'
import { classifyCategoryWriteFailure } from '@/features/categories/use-category-write'
import { classifyGoalCreateFailure } from '@/features/goals/use-create-goal'
import { classifyRepaymentWriteFailure } from '@/features/loans/use-loan-repayment-mutation'
import { classifyPortfolioCreateFailure } from '@/features/portfolios/use-create-portfolio'
import { classifyPortfolioSettingsFailure } from '@/features/portfolios/use-portfolio-settings'
import { classifyManualTransactionFailure } from '@/features/transactions/use-create-manual-transaction'

import { ApiError } from './errors'

/** "Unknown" keeps these forms closed until the lists were read, which a save that never left needs not. */
it.each([
  classifyOfflineAccountCreateFailure, classifyCategoryWriteFailure, classifyGoalCreateFailure, classifyRepaymentWriteFailure,
  classifyPortfolioCreateFailure, classifyPortfolioSettingsFailure, classifyManualTransactionFailure,
].map((classify) => [classify.name, classify] as const))('%s tells a save that never left the phone from one without an answer', (_name, classify) => {
  expect(classify(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))).toBe('cancelled')
  expect(classify(new ApiError('network'))).toBe('unknown')
})
