import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormBar } from '@/components/ui/form-bar'
import { SafeAreaView, UnderTopBarProvider } from '@/components/ui/screen-safe-area'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

import type { FeedbackCategory } from './link-policy'

export type FeedbackDialogProps = Readonly<{
  visible: boolean
  pending: boolean
  failed: boolean
  onCancel: () => void
  onSubmit: (input: { category: FeedbackCategory; message: string }) => void | Promise<void>
}>

const CATEGORIES: readonly FeedbackCategory[] = ['bug', 'feature_request', 'other']

/** A categorized feedback dialog (bug / feature request / other + free text), submitted
 * through the approved support-mail channel — see link-policy's buildFeedbackMailDestination. */
export function FeedbackDialog({ visible, pending, failed, onCancel, onSubmit }: FeedbackDialogProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [category, setCategory] = useState<FeedbackCategory | null>(null)
  const [message, setMessage] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  if (!visible) return null

  const submit = async () => {
    if (pending) return
    if (!category) {
      setValidationError(t('more.feedback.categoryRequired'))
      return
    }
    if (!message.trim()) {
      setValidationError(t('more.feedback.messageRequired'))
      return
    }
    setValidationError(null)
    await onSubmit({ category, message })
  }

  return (
    <Modal animationType="slide" presentationStyle="fullScreen" visible={visible} testID="feedback-modal" onRequestClose={() => { if (!pending) onCancel() }}>
      <UnderTopBarProvider active={false}>
        <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.safe}>
            <FormBar title={t('more.feedback.title')} closeLabel={t('common.close')} closeDisabled={pending} onClose={onCancel} />
            <ScrollView testID="feedback-content" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              <Text allowFontScaling style={[styles.description, { color: palette.mutedForeground }]}>
                {t('more.feedback.description')}
              </Text>

              <View accessibilityRole="radiogroup" style={styles.categories}>
                {CATEGORIES.map((value) => (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={t(`more.feedback.categories.${value}`)}
                    accessibilityState={{ checked: category === value, disabled: pending }}
                    disabled={pending}
                    onPress={() => { setCategory(value); setValidationError(null) }}
                    style={({ pressed }) => [
                      styles.category,
                      { borderColor: category === value ? palette.primary : palette.border },
                      category === value && { backgroundColor: palette.primarySoft },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text allowFontScaling style={[styles.categoryText, { color: palette.foreground }]}>
                      {t(`more.feedback.categories.${value}`)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <TextInput
                accessibilityLabel={t('more.feedback.messageLabel')}
                editable={!pending}
                multiline
                onChangeText={(value) => { setMessage(value); setValidationError(null) }}
                placeholder={t('more.feedback.messagePlaceholder')}
                placeholderTextColor={palette.mutedForeground}
                style={[styles.input, { color: palette.foreground, borderColor: palette.border, backgroundColor: palette.background }]}
                value={message}
              />

              {validationError ? (
                <Text accessibilityRole="alert" allowFontScaling style={[styles.notice, { color: palette.destructive }]}>
                  {validationError}
                </Text>
              ) : null}
              {failed ? (
                <Text accessibilityRole="alert" allowFontScaling style={[styles.notice, { color: palette.destructive }]}>
                  {t('more.feedback.submitError')}
                </Text>
              ) : null}

            </ScrollView>
            <View style={[styles.actions, { borderTopColor: palette.border }]}>
              <Button block label={pending ? t('more.feedback.sending') : t('more.feedback.submit')} onPress={submit} loading={pending} />
              <Button block label={t('common.cancel')} onPress={onCancel} disabled={pending} variant="ghost" />
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </UnderTopBarProvider>
    </Modal>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  description: { ...textStyles.body },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  category: {
    minHeight: themeTokens.touchTarget.minimum,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: themeTokens.radius.pill,
    paddingHorizontal: themeTokens.spacing[4],
  },
  categoryText: { ...textStyles.bodyStrong, fontWeight: '600' as const },
  input: { ...textStyles.body, minHeight: 96, borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3], textAlignVertical: 'top' },
  notice: { ...textStyles.meta },
  actions: { padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[2], borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.72 },
})
