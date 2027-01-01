import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Sheet } from '@/components/ui/sheet'
import { mapCategories } from '@/features/categories/categories-view-model'
import { useCategories } from '@/features/categories/use-categories'
import { useChangedSinceOpening, useDiscardOnClose } from '@/lib/navigation/discard-guard'

import { installmentPlanEditSchema, type InstallmentPlanDetailDto } from './installments-contract'
import { classifyInstallmentWriteFailure, useEditInstallmentPlan, type InstallmentWriteFailure } from './use-installment-plan-mutations'

export function InstallmentPlanEditor({ plan, onClose }: { plan: InstallmentPlanDetailDto; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const categories = useCategories()
  const edit = useEditInstallmentPlan()
  const saving = useRef(false)
  const [failure, setFailure, turn] = useRefusal<InstallmentWriteFailure>()
  const [description, setDescription] = useState(plan.description)
  const [category, setCategory] = useState(plan.categoryKey ?? 0)
  const choices = categories.data
    ? mapCategories(categories.data, t, i18n.resolvedLanguage ?? i18n.language).flatMap((item) => [item, ...item.children])
    : []
  const changes = installmentPlanEditSchema.safeParse({
    ...(description.trim() !== plan.description.trim() ? { description } : {}),
    ...(category !== (plan.categoryKey ?? 0) ? { categoryKey: category || null } : {}),
  })
  const close = useDiscardOnClose({ dirty: useChangedSinceOpening([description, category]), busy: edit.isPending, onClose })
  const save = async () => {
    if (!changes.success || saving.current) return
    saving.current = true
    setFailure(null)
    try {
      await edit.mutateAsync({ planId: plan.installmentPlanKey, changes: changes.data })
      onClose()
    } catch (error) {
      // Shown inline, with the draft kept for another try.
      setFailure(classifyInstallmentWriteFailure(error))
    } finally {
      saving.current = false
    }
  }

  if (categories.isAccessTransition) return null
  return (
    <Sheet
      visible
      title={t('installments.editTitle')}
      closeLabel={t('common.close')}
      onClose={() => void close()}
      footer={<Button label={t('common.save')} onPress={save} disabled={!changes.success || edit.isPending} loading={edit.isPending} />}
    >
      {failure ? <Notice key={turn} scrollIntoView tone="destructive" message={t(`installments.failures.${failure}`)} /> : null}
      <FormGroup>
        <FormTextRow
          label={t('installments.create.description')}
          accessibilityLabel={t('installments.create.description')}
          editable={!edit.isPending}
          value={description}
          maxLength={255}
          onChangeText={setDescription}
        />
        {categories.data ? (
          <FormSelectRow
            accessibilityLabel={t('transactionCreate.categoryOptional')}
            label={t('transactionCreate.category')}
            disabled={edit.isPending}
            options={[{ value: 0, label: t('transactionCreate.noCategory') }, ...choices.map(({ id, name }) => ({ value: id, label: name }))]}
            placeholder={category ? t('common.unavailable') : t('transactionCreate.noCategory')}
            value={category}
            onChange={setCategory}
          />
        ) : null}
      </FormGroup>
      {categories.isError && !categories.data ? (
        <Notice message={t('categories.errorTitle')} action={<Button label={t('common.retry')} variant="outline" onPress={() => void categories.refetch()} />} />
      ) : null}
    </Sheet>
  )
}
