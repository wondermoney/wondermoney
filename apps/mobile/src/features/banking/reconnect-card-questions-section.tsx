import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { ReconnectCardAnswer, ReconnectCardQuestionDto } from './reconnect-card-questions-contract'
import type { ReconnectCardQuestionFailure } from './use-reconnect-card-questions'

export type ReconnectCardQuestionAnswering = Readonly<{ questionId: number; answer: ReconnectCardAnswer }>
export type ReconnectCardQuestionFailureState = Readonly<{ questionId: number; failure: ReconnectCardQuestionFailure }>

export type ReconnectCardQuestionsSectionProps = {
  questions: readonly ReconnectCardQuestionDto[]
  onAnswer: (questionId: number, answer: ReconnectCardAnswer) => void
  answering?: ReconnectCardQuestionAnswering | null
  failure?: ReconnectCardQuestionFailureState | null
  /** A household viewer, who may not change anything, is offered no choice. */
  readOnly?: boolean
}

/**
 * The cards a Reconnect of the person's could not match for sure to an account they already have,
 * each asking whether it is the same card as one of its look-alikes (their own accounts) or a
 * different one (web `components/banking/ReconnectCardQuestions.tsx`). Renders nothing with nothing
 * to answer.
 */
export function ReconnectCardQuestionsSection({ questions, onAnswer, answering, failure, readOnly = false }: ReconnectCardQuestionsSectionProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (questions.length === 0) return null

  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { borderColor: palette.border }]} testID="reconnect-card-questions">
      <Text accessibilityRole="header" variant="metaStrong">{t('banking.reconnectCardQuestions.title', { count: questions.length })}</Text>
      <Text tone="muted" variant="meta">{t('banking.reconnectCardQuestions.description')}</Text>
      {questions.map((question, index) => {
        const card = question.sessionAccountName?.trim() || question.institutionName
        const hasLookAlikes = question.lookAlikes.length > 0
        const busy = answering?.questionId === question.questionId ? answering.answer : null
        const questionFailure = failure?.questionId === question.questionId ? failure.failure : null
        return (
          <View key={question.questionId} style={[styles.question, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }]}>
            <Text variant="meta">
              {hasLookAlikes
                ? t('banking.reconnectCardQuestions.question', { bank: question.institutionName, card })
                : t('banking.reconnectCardQuestions.questionNoneLeft', { bank: question.institutionName, card })}
            </Text>
            {readOnly ? null : (
              <>
                <View style={styles.actions}>
                  {question.lookAlikes.map((lookAlike) => (
                    <Button
                      disabled={answering != null}
                      key={lookAlike.accountKey}
                      label={t('banking.reconnectCardQuestions.sameCard', { account: lookAlike.accountName?.trim() || t('banking.reconnectCardQuestions.unnamedAccount') })}
                      loading={busy?.choice === 'same_card' && busy.accountKey === lookAlike.accountKey}
                      onPress={() => onAnswer(question.questionId, { choice: 'same_card', accountKey: lookAlike.accountKey })}
                    />
                  ))}
                  <Button
                    disabled={answering != null}
                    label={t(hasLookAlikes ? 'banking.reconnectCardQuestions.different' : 'banking.reconnectCardQuestions.addNew')}
                    loading={busy?.choice === 'different'}
                    onPress={() => onAnswer(question.questionId, { choice: 'different' })}
                    variant="secondary"
                  />
                  {hasLookAlikes ? null : (
                    <Button
                      disabled={answering != null}
                      label={t('banking.reconnectCardQuestions.dismiss')}
                      loading={busy?.choice === 'dismiss'}
                      onPress={() => onAnswer(question.questionId, { choice: 'dismiss' })}
                      variant="ghost"
                    />
                  )}
                </View>
                <Text tone="muted" variant="label">{t('banking.reconnectCardQuestions.choiceHint')}</Text>
              </>
            )}
            {questionFailure ? (
              <Text accessibilityRole="alert" tone="destructive" variant="meta">
                {t(FAILURE_COPY[questionFailure] ?? 'banking.reconnectCardQuestions.failed')}
              </Text>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

const FAILURE_COPY: Partial<Record<ReconnectCardQuestionFailure, string>> = {
  'connection-ended': 'banking.reconnectCardQuestions.connectionEnded',
  unavailable: 'banking.reconnectCardQuestions.unavailable',
}

const styles = StyleSheet.create({
  notice: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[2] },
  question: { gap: themeTokens.spacing[2], paddingTop: themeTokens.spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
