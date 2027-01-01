import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { classifyAccountDeleteFailure } from '@/features/accounts/use-account-delete-mutation'
import { classifyOfflineAccountCreateFailure } from '@/features/accounts/use-create-offline-account'
import { classifyBankConnectionDisconnectFailure } from '@/features/banking/use-bank-connection-disconnect-mutation'
import { classifySimplefinConnectFailure } from '@/features/banking/use-connect-simplefin'
import { classifyAddBudgetCategoryFailure } from '@/features/budgets/use-add-budget-category'
import { classifyBudgetAccountsWriteFailure } from '@/features/budgets/use-budget-accounts-mutation'
import { classifyBudgetCategoryDeleteFailure } from '@/features/budgets/use-budget-category-delete-mutation'
import { classifyBudgetCategoryWriteFailure } from '@/features/budgets/use-budget-category-mutation'
import { classifyBudgetDeleteFailure } from '@/features/budgets/use-budget-delete-mutation'
import { classifyCreateBudgetFailure } from '@/features/budgets/use-create-budget'
import { classifyCategoryWriteFailure } from '@/features/categories/use-category-write'
import { classifyGroupFailure } from '@/features/expense-groups/expense-groups-view-model'
import { classifyGoalCreateFailure } from '@/features/goals/use-create-goal'
import { classifyGoalWriteFailure } from '@/features/goals/use-goal-mutations'
import { classifyAcceptInviteFailure, classifyHouseholdWriteFailure } from '@/features/household/household-write-failures'
import { classifyInstallmentLinkFailure, classifyInstallmentWriteFailure } from '@/features/installments/use-installment-plan-mutations'
import { classifyRepaymentWriteFailure } from '@/features/loans/use-loan-repayment-mutation'
import { classifyUpdateNotificationFailure } from '@/features/notifications/use-notification-preferences'
import { classifyPortfolioCreateFailure } from '@/features/portfolios/use-create-portfolio'
import { classifyDeletePortfolioTransactionFailure } from '@/features/portfolios/use-delete-portfolio-transaction'
import { classifyEditPortfolioTransactionFailure } from '@/features/portfolios/use-edit-portfolio-transaction'
import { classifyPortfolioLinkFailure } from '@/features/portfolios/use-portfolio-account-link'
import { classifyPortfolioSettingsFailure } from '@/features/portfolios/use-portfolio-settings'
import { classifyDeleteAccountFailure } from '@/features/security/use-delete-account'
import { classifyProfileUpdateFailure } from '@/features/self/use-update-profile'
import { classifyTagManageFailure, classifyTagWriteFailure } from '@/features/tags/use-tags'
import { classifyReimbursementFailure } from '@/features/transactions/reimbursements-view-model'
import { classifyMatchFailure } from '@/features/transactions/transaction-match-view-model'
import { classifyManualTransactionFailure } from '@/features/transactions/use-create-manual-transaction'

import { ApiError } from './errors'

/** "Unknown" keeps a form closed or says that it may be saved, which is wrong for a save that never left. */
it.each(([
  [classifyOfflineAccountCreateFailure, 'cancelled', 'unknown'],
  [classifyCategoryWriteFailure, 'cancelled', 'unknown'],
  [classifyGoalCreateFailure, 'cancelled', 'unknown'],
  [classifyRepaymentWriteFailure, 'cancelled', 'unknown'],
  [classifyPortfolioCreateFailure, 'cancelled', 'unknown'],
  [classifyPortfolioSettingsFailure, 'cancelled', 'unknown'],
  [classifyManualTransactionFailure, 'cancelled', 'unknown'],
  [classifyDeleteAccountFailure, 'cancelled', 'unknown'],
  [classifyProfileUpdateFailure, 'cancelled', 'unknown'],
  [classifyCreateBudgetFailure, 'general', 'unknown'],
  [classifyAddBudgetCategoryFailure, 'general', 'unknown'],
  [classifyDeletePortfolioTransactionFailure, 'general', 'unknown'],
  [classifyEditPortfolioTransactionFailure, 'general', 'unknown'],
  [classifyPortfolioLinkFailure, { failure: 'general', holder: null }, { failure: 'unknown', holder: null }],
  [classifyAccountDeleteFailure, 'general', 'network-ambiguous'],
  [classifyBankConnectionDisconnectFailure, 'general', 'network-ambiguous'],
  [classifyBudgetAccountsWriteFailure, 'general', 'network-ambiguous'],
  [classifyBudgetCategoryWriteFailure, 'general', 'network-ambiguous'],
  [classifyBudgetCategoryDeleteFailure, 'general', 'network-ambiguous'],
  [classifyBudgetDeleteFailure, 'general', 'network-ambiguous'],
  [classifyGoalWriteFailure, 'unsent', 'network-ambiguous'],
  [classifyHouseholdWriteFailure, 'general', 'network-ambiguous'],
  [classifyAcceptInviteFailure, 'general', 'network-ambiguous'],
  [classifyUpdateNotificationFailure, 'unsent', 'unknown'],
  [classifyInstallmentWriteFailure, 'general', 'network'],
  [classifyInstallmentLinkFailure, 'general', 'network'],
  [classifySimplefinConnectFailure, { reason: 'general', serverMessage: null }, { reason: 'network', serverMessage: null }],
  [classifyGroupFailure, 'error', 'network'],
  [classifyReimbursementFailure, 'error', 'network'],
  [classifyMatchFailure, 'error', 'network'],
  [classifyTagWriteFailure, 'error', 'network'],
  [classifyTagManageFailure, 'error', 'network'],
] as const).map(([classify, unsent, unanswered]) => [classify.name, classify, unsent, unanswered] as const))('%s tells a save that never left the phone from one without an answer', (_name, classify, unsent, unanswered) => {
  expect(classify(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))).toEqual(unsent)
  expect(classify(new ApiError('network'))).toEqual(unanswered)
})

/** Where both mean the same: a read, or a message that only says to check the connection and try again. `errors.ts` defines the two. */
const SAME_EITHER_WAY = new Set([
  'features/accounts/follow-account-recalculation.ts',
  'features/accounts/use-account-recalculation.ts',
  'features/assistant/use-assistant-consent.ts',
  'features/banking/enable-banking-setup-view-model.ts',
  'features/banking/use-start-bank-connection.ts',
  'features/imports/import-failure-analytics.ts',
  'features/onboarding/use-complete-onboarding.ts',
  'features/portfolios/use-portfolio-import.ts',
  'features/rules/use-rules.ts',
  'features/transactions/use-transaction-import-session.ts',
  'features/transactions/use-transaction-import.ts',
  'features/transactions/use-transaction-ocr.ts',
  'lib/api/errors.ts',
  'lib/auth/provision-app-user.ts',
])

it('every check for a lost connection first asks whether the save left the phone', () => {
  const root = join(__dirname, '../..')
  const found = new Set<string>()
  const forgotten: string[] = []
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) continue
    const path = join(entry.parentPath, entry.name)
    const file = relative(root, path)
    const lines = readFileSync(path, 'utf8').split('\n')
    lines.forEach((line, index) => {
      if (!/\bcode\s*[!=]==?\s*['"]network['"]/.test(line)) return
      found.add(file)
      // The function (or other top-level declaration) the check is in, down to the check.
      let start = index
      while (start > 0 && !/^[a-z]/.test(lines[start]!)) start -= 1
      if (!/\b(?:isUnsentWrite|mayHaveBeenSaved)\(/.test(lines.slice(start, index + 1).join('\n')) && !SAME_EITHER_WAY.has(file)) forgotten.push(`${file}:${index + 1}`)
    })
  }
  expect(forgotten).toEqual([])
  expect([...SAME_EITHER_WAY].filter((file) => !found.has(file))).toEqual([])
})
