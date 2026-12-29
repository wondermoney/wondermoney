import type { FirstAction } from '@wondermoney/shared/onboarding-goals'
import { useTranslation } from 'react-i18next'

import type { IconName } from '@/components/ui/icon'
import { NoAccountOptionList } from '@/features/accounts/no-account-options'

export const simplefinPath = '/more/banking/simplefin/connect'

export const creationPaths = {
  budget: '/budgets/create',
  portfolio: '/portfolio/create',
  goal: '/goals/create',
} as const

export type Creation = keyof typeof creationPaths
export { firstAction, startingPoints, type FirstAction } from '@wondermoney/shared/onboarding-goals'

export const actionIcons: Record<FirstAction, IconName> = {
  connect: 'landmark',
  import: 'file-text',
  manual: 'pencil',
  card: 'credit-card',
  portfolio: 'line-chart',
  budget: 'pie-chart',
  goal: 'target',
}

export function StartingPoints({ actions, onStart, pending = false }: {
  actions: readonly FirstAction[]; onStart: (action: FirstAction) => void; pending?: boolean
}) {
  const { t } = useTranslation()
  return <NoAccountOptionList options={actions.map((action) => ({
    key: action,
    icon: actionIcons[action],
    label: t(`onboarding.firstAction.${action}.title`),
    hint: action === 'manual' ? t('home.noAccounts.manualHint') : undefined,
    disabled: pending,
    onPress: () => onStart(action),
  }))} />
}
