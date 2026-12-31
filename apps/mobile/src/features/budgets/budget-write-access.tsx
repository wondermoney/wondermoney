import { Redirect } from 'expo-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { isHouseholdViewer } from '@/features/expense-groups/expense-groups-view-model'
import { useHousehold } from '@/features/household/use-household'
import { usePalette } from '@/theme/use-palette'

import { BudgetLoading } from './budgets-screen'

/** A saved link can reach a write-only screen without opening a budget first. */
export function BudgetWriteGuard({ children }: { children: ReactNode }) {
  const household = useHousehold()
  const palette = usePalette()
  const { t } = useTranslation()
  if (household.isPending) return <BudgetLoading label={t('budgets.loading')} palette={palette} />
  if (household.isError || !household.data || isHouseholdViewer(household.data)) return <Redirect href="/budgets" />
  return children
}
