import { Redirect } from 'expo-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { usePalette } from '@/theme/use-palette'

import { BudgetLoading } from './budgets-screen'

/**
 * A saved link can reach a budget form without opening a budget first. The rule is the one the
 * budget's own buttons follow: a household that can't be read for a moment closes no form.
 */
export function BudgetWriteGuard({ children }: { children: ReactNode }) {
  const { access } = useHouseholdWriteAccess()
  const palette = usePalette()
  const { t } = useTranslation()
  if (access === 'checking') return <BudgetLoading label={t('budgets.loading')} palette={palette} />
  if (access === 'refused') return <Redirect href="/budgets" />
  return children
}
