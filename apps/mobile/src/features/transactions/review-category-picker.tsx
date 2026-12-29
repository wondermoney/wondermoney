import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormSelectRow } from '@/components/ui/form-row'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import type { CategoryViewModel } from '@/features/categories/categories-view-model'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import type { ReviewResult, TransactionCategoryState } from './transactions-screen'

export function ReviewCategoryPicker({ description, categories, status, onApply, onClose }: {
  description: string
  categories: readonly CategoryViewModel[]
  status: TransactionCategoryState['status']
  onApply: (id: number) => Promise<ReviewResult>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<ReviewResult | null>(null)
  const category = categories.find((option) => option.id === draft)
  const save = async () => {
    if (!category || saving) return
    setSaving(true)
    const result = await onApply(category.id)
    setSaving(false)
    if (result !== 'success') {
      setError(result)
      return
    }
    captureAnalyticsEvent('in_app_nudge_interacted', { action: 'completed', nudge: 'first_spending' })
    onClose()
  }
  return (
    <Sheet visible title={t('transactions.confirmCategoryTitle')} closeLabel={t('transactions.cancel')} onClose={() => { if (!saving) onClose() }}
      footer={<Button label={t('transactions.confirmCategory')} disabled={!category} loading={saving} onPress={save} />}>
      <Text variant="metaStrong">{description}</Text>
      {status === 'loaded' ? (
        <FormSelectRow
          label={t('transactions.categoryFilter')}
          placeholder={t('transactions.chooseCategory')}
          disabled={saving}
          options={categories.map((option) => ({
            value: option.id, label: option.name, leading: <EntityMark icon={{ name: option.icon, bgColor: option.color }} size="sm" />,
          }))}
          value={draft}
          onChange={(id) => { setError(null); setDraft(id) }}
        />
      ) : <Text variant="meta">{t(status === 'error' ? 'transactions.categoriesError' : 'transactions.categoriesLoading')}</Text>}
      {category ? <Text variant="meta">{t('transactions.insight.confirm', { description, category: category.name })}</Text> : null}
      {error ? <Text accessibilityRole="alert" variant="meta">{t(`transactions.reviewResult.${error}`)}</Text> : null}
    </Sheet>
  )
}
