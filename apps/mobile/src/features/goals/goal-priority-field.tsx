import { useTranslation } from 'react-i18next'

import { FormSelectRow } from '@/components/ui/form-row'

const levels = ['goalCreate.low', 'goalCreate.medium', 'goalCreate.high'] as const
export const priorityLabel = (priority: number) => levels[priority] ?? levels[0]

export function GoalPriorityField({ value, onChange, disabled }: { value: number; onChange: (value: number) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  return (
    <FormSelectRow
      disabled={disabled}
      label={t('goalCreate.priority')}
      options={levels.map((key, index) => ({ value: index, label: t(key) }))}
      placeholder={t('goalCreate.notSet')}
      onChange={onChange}
      value={value}
    />
  )
}
