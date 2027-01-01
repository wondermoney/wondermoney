import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { FormNotice, TextField } from '@/features/transactions/form-field'
import { useChangedSinceOpening, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { FeedbackCategory } from './link-policy'
import { SupportEmail } from './support-email'

export type FeedbackDialogProps = Readonly<{
  pending: boolean
  failed: boolean
  onCancel: () => void
  onSubmit: (input: { category: FeedbackCategory; message: string }) => void | Promise<void>
}>

const CATEGORIES: readonly FeedbackCategory[] = ['bug', 'feature_request', 'other']

/**
 * Feedback in a sheet: a category and a message, sent through the approved support mail
 * (link-policy's `buildFeedbackMailDestination`). Mount it only while open: what is typed is a draft until Send.
 */
export function FeedbackDialog({ pending, failed, onCancel, onSubmit }: FeedbackDialogProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [category, setCategory] = useState<FeedbackCategory | null>(null)
  const [message, setMessage] = useState('')
  const [missing, setMissing] = useState<'category' | 'message' | null>(null)
  const close = useDiscardOnClose({ dirty: useChangedSinceOpening([category, message]), busy: pending, onClose: onCancel })

  const submit = async () => {
    if (pending) return
    if (!category) return setMissing('category')
    if (!message.trim()) return setMissing('message')
    setMissing(null)
    await onSubmit({ category, message })
  }

  return (
    <Sheet
      closeLabel={t('common.close')}
      footer={<Button block disabled={pending} label={pending ? t('more.feedback.sending') : t('more.feedback.submit')} loading={pending} onPress={() => void submit()} />}
      onClose={() => void close()}
      testID="feedback-sheet"
      title={t('more.feedback.title')}
      visible
    >
      <View style={styles.stack}>
        <Text tone="muted" variant="body">{t('more.feedback.description')}</Text>

        <View accessibilityRole="radiogroup" style={styles.categories}>
          {CATEGORIES.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={t(`more.feedback.categories.${value}`)}
              accessibilityState={{ checked: category === value, disabled: pending }}
              disabled={pending}
              onPress={() => { setCategory(value); setMissing(null) }}
              style={({ pressed }) => [
                styles.category,
                { borderColor: category === value ? palette.primary : palette.border },
                category === value && { backgroundColor: palette.primarySoft },
                pressed && styles.pressed,
              ]}
            >
              <Text variant="bodyStrong">{t(`more.feedback.categories.${value}`)}</Text>
            </Pressable>
          ))}
        </View>

        <TextField
          editable={!pending}
          invalid={missing === 'message'}
          label={t('more.feedback.messageLabel')}
          multiline
          onChangeText={(value) => { setMessage(value); setMissing(null) }}
          placeholder={t('more.feedback.messagePlaceholder')}
          value={message}
        />

        {/* Last, so they scroll into view right above Send. In the footer they could push it off a small screen with large text. */}
        {missing ? <FormNotice tone="destructive">{t(`more.feedback.${missing}Required`)}</FormNotice> : null}
        {failed ? <Notice action={<SupportEmail />} message={t('more.feedback.submitError')} scrollIntoView tone="destructive" /> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  stack: { gap: themeTokens.spacing[4] },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  category: {
    minHeight: themeTokens.touchTarget.minimum,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: themeTokens.radius.pill,
    paddingHorizontal: themeTokens.spacing[4],
  },
  pressed: { opacity: 0.72 },
})
