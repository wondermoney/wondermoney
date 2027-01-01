import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { fieldFrame } from '@/components/ui/field-frame'
import { FormBar } from '@/components/ui/form-bar'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Icon, type IconName } from '@/components/ui/icon'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { ScrollIntoViewContext, useScrollIntoView } from '@/components/ui/scroll-into-view'
import { Text } from '@/components/ui/text'
import { ProposalBlock } from '@/features/assistant-proposals/pending-changes-screen'
import type { ProposalDecision } from '@/features/assistant-proposals/proposals-contract'
import type { ProposalListItem } from '@/features/assistant-proposals/proposals-view-model'
import type { ProposalDecisionFailure } from '@/features/assistant-proposals/use-assistant-proposals'
import { useResendVerificationEmail } from '@/features/auth/use-resend-verification-email'
import { SettingsLoading } from '@/features/more/settings-ui'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

import { MAX_MESSAGE_LENGTH } from './assistant-contract'
import type { AssistantChatFailure } from './use-assistant-chat'

export type AssistantScreenState = 'ai-hidden' | 'chat' | 'consent' | 'error' | 'loading'

export type AssistantMessageView = Readonly<{
  id: number
  role: 'assistant' | 'user'
  text: string
  proposals: readonly Readonly<{ item: ProposalListItem; decision: ProposalDecision | null; failure: ProposalDecisionFailure | null }>[]
}>

export type AssistantScreenProps = Readonly<{
  state: AssistantScreenState
  /** Who runs the model: the hosted service's provider, or whatever this server's owner chose. */
  provider: 'hosted' | 'other'
  messages: readonly AssistantMessageView[]
  input: string
  busy: boolean
  failure: AssistantChatFailure | null
  loadFailure: 'general' | 'network' | null
  consentSaving: boolean
  consentFailure: 'demo' | 'general' | null
  pendingProposalId: number | null
  onApply: (proposalId: number) => void
  onChangeInput: (value: string) => void
  onClose: () => void
  onDismiss: (proposalId: number) => void
  onEnable: () => void
  onRetry: () => void
  onSend: (question: string) => void
  onStop: () => void
}>

/** More › Assistant (web's assistant panel): the consent page until the person turns it on, then one temporary chat. */
export function AssistantScreen(props: AssistantScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { loadFailure, onClose, onRetry, state } = props
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('common.close')} onClose={onClose} testID="assistant-bar" title={t('assistant.title')} />
      {state === 'chat' ? <Chat {...props} /> : null}
      {state === 'consent' ? <Consent {...props} /> : null}
      {state === 'loading' ? <View style={styles.message}><SettingsLoading label={t('assistant.loading')} /></View> : null}
      {state === 'ai-hidden' ? <View style={styles.message}><Notice message={t('assistant.aiHidden')} /></View> : null}
      {state === 'error' ? (
        <View style={styles.message}>
          <Notice action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />} message={t(loadFailure === 'network' ? 'assistant.failure.network' : 'assistant.loadError')} />
        </View>
      ) : null}
    </SafeAreaView>
  )
}

function Consent({ consentFailure, consentSaving, onClose, onEnable, provider }: AssistantScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const points: readonly { body: string; icon: IconName; title: string }[] = [
    { body: t(`assistant.consent.provider.${provider}`), icon: 'share', title: t('assistant.consent.provider.title') },
    { body: t('assistant.consent.readOnly.body'), icon: 'lock', title: t('assistant.consent.readOnly.title') },
    { body: t('assistant.consent.temporary.body'), icon: 'message-square', title: t('assistant.consent.temporary.title') },
  ]
  return (
    <FormScrollView contentContainerStyle={styles.consent} testID="assistant-consent">
      <View style={styles.page}>
        <Text accessibilityRole="header" variant="section">{t('assistant.consent.title')}</Text>
        <Text tone="muted" variant="body">{t('assistant.consent.description')}</Text>
        {points.map(({ body, icon, title }) => (
          <View key={title} accessible style={styles.point}>
            <Icon color={palette.primary} name={icon} size={themeTokens.size.icon} />
            <View style={styles.pointText}>
              <Text variant="bodyStrong">{title}</Text>
              <Text tone="muted" variant="meta">{body}</Text>
            </View>
          </View>
        ))}
        {consentFailure ? <Notice scrollIntoView message={t(consentFailure === 'demo' ? 'assistant.failure.demo' : 'assistant.consent.saveError')} tone="destructive" /> : null}
        <Button block label={t('assistant.consent.enable')} loading={consentSaving} onPress={onEnable} testID="assistant-enable" />
        <Button block disabled={consentSaving} label={t('assistant.consent.notNow')} onPress={onClose} variant="outline" />
      </View>
    </FormScrollView>
  )
}

function Chat({ busy, failure, input, messages, onApply, onChangeInput, onDismiss, onSend, onStop, pendingProposalId }: AssistantScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const scroll = useRef<ScrollViewInstance>(null)
  // Follow the reply as it grows, unless the person scrolled up to read.
  const following = useRef(true)
  const area = useScrollIntoView(scroll)
  /**
   * The proposal whose Apply or Dismiss was the last thing touched: only its refusal scrolls into view. Once the
   * person scrolls, types or asks something else, it stays under its proposal and the chat stays where it is.
   */
  const [deciding, setDeciding] = useState<number | null>(null)
  const [focused, setFocused] = useState(false)
  const last = messages.at(-1)
  const problem = useFailureMessage(failure)
  useAnnounceOutcome(busy, messages.filter(({ role }) => role === 'assistant').at(-1), problem)

  const follow = () => { if (following.current && messages.length > 0) scroll.current?.scrollToEnd({ animated: false }) }
  const send = (question: string) => {
    following.current = true
    setDeciding(null)
    onSend(question)
  }
  const decide = (proposalId: number, decision: (proposalId: number) => void) => {
    // At the end, the chat already follows what is added.
    setDeciding(following.current ? null : proposalId)
    decision(proposalId)
  }

  return (
    <KeyboardAvoidingView automaticOffset behavior="padding" style={styles.fill}>
      <ScrollIntoViewContext value={area.scrollIntoView}>
        <ScrollView
          ref={scroll}
          contentContainerStyle={styles.chat}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={follow}
          // The keyboard makes the chat shorter.
          onLayout={(event) => { area.onLayout(event); follow() }}
          onScroll={(event) => {
            area.onScroll(event)
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
            following.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - FOLLOW_DISTANCE
          }}
          onScrollBeginDrag={() => setDeciding(null)}
          scrollEventThrottle={100}
          style={styles.fill}
          testID="assistant-chat"
        >
          <View style={styles.page}>
            {messages.length === 0 ? <Suggestions onSend={send} /> : null}
            {messages.map((message) => (
              <View key={message.id} style={styles.turn}>
                {message.text ? <Bubble role={message.role} text={message.text} /> : null}
                {message.proposals.map(({ decision, failure: decisionFailure, item }) => (
                  <View key={item.id} style={styles.turn}>
                    <View style={[styles.proposal, { borderColor: palette.border }]}>
                      <ProposalBlock
                        busy={pendingProposalId === item.id}
                        decided={decision ? t(decision === 'apply' ? 'assistant.proposal.applied' : 'assistant.proposal.dismissed') : undefined}
                        inert={pendingProposalId !== null && pendingProposalId !== item.id}
                        onApply={() => decide(item.id, onApply)}
                        onDismiss={() => decide(item.id, onDismiss)}
                        proposal={item}
                      />
                    </View>
                    {decisionFailure ? <Notice scrollIntoView={deciding === item.id} message={t(decisionFailure === 'gone' ? 'assistant.proposal.gone' : `pendingChanges.failure.${decisionFailure}`)} tone="destructive" /> : null}
                  </View>
                ))}
              </View>
            ))}
            {busy && last?.role !== 'assistant' ? (
              <View accessibilityLabel={t('assistant.chat.working')} accessibilityLiveRegion="polite" accessible style={styles.working}>
                <ActivityIndicator color={palette.mutedForeground} />
                <Text tone="muted" variant="meta">{t('assistant.chat.working')}</Text>
              </View>
            ) : null}
            {failure && problem ? <ChatFailure failure={failure} message={problem} /> : null}
            {busy ? null : <Text tone="muted" variant="label">{t('assistant.chat.note')}</Text>}
          </View>
        </ScrollView>
      </ScrollIntoViewContext>

      <View style={[styles.composer, { borderTopColor: palette.border }]}>
        <View style={styles.inputRow}>
          <TextInput
            accessibilityLabel={t('assistant.chat.inputLabel')}
            maxLength={MAX_MESSAGE_LENGTH}
            multiline
            onBlur={() => setFocused(false)}
            onChangeText={(value) => { setDeciding(null); onChangeInput(value) }}
            onFocus={() => setFocused(true)}
            placeholder={t('assistant.chat.placeholder')}
            placeholderTextColor={palette.mutedForeground}
            style={[styles.input, textStyles.input, fieldFrame(palette, focused, false), { color: palette.foreground }]}
            testID="assistant-input"
            value={input}
          />
          {busy
            ? <Button icon="square" label={t('assistant.chat.stop')} onPress={onStop} size="icon" testID="assistant-stop" variant="secondary" />
            : <Button disabled={!input.trim()} icon="arrow-up" label={t('assistant.chat.send')} onPress={() => send(input)} size="icon" testID="assistant-send" />}
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

/** How close to the end still counts as reading the newest text. */
const FOLLOW_DISTANCE = 80

/**
 * Reads out each answer once, when it is complete, instead of every few words as it grows. What
 * went wrong follows the part that arrived, in one announcement: on iOS a second one cuts off the first.
 */
function useAnnounceOutcome(busy: boolean, reply: AssistantMessageView | undefined, problem: string | null) {
  const wasBusy = useRef(busy)
  // A question that got no reply leaves the one before it as the last.
  const announced = useRef(reply?.id)
  useEffect(() => {
    const ended = wasBusy.current && !busy
    wasBusy.current = busy
    if (!ended) return
    const text = reply && reply.id !== announced.current ? reply.text : ''
    announced.current = reply?.id
    const outcome = [text, problem].filter(Boolean).join('\n')
    if (outcome) AccessibilityInfo.announceForAccessibility(outcome)
  }, [busy, problem, reply])
}

function Suggestions({ onSend }: { onSend: (question: string) => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.turn}>
      <Text accessibilityRole="header" tone="muted" variant="meta">{t('assistant.chat.suggestionsTitle')}</Text>
      {(['spending', 'recurring', 'cashFlow'] as const).map((id) => {
        const question = t(`assistant.chat.suggestions.${id}`)
        return (
          <Pressable
            key={id}
            accessibilityRole="button"
            onPress={() => onSend(question)}
            style={({ pressed }) => [styles.suggestion, { borderColor: palette.border }, pressed && { backgroundColor: palette.muted }]}
          >
            <Text variant="body">{question}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function Bubble({ role, text }: Pick<AssistantMessageView, 'role' | 'text'>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const mine = role === 'user'
  return (
    <View
      accessible
      accessibilityLabel={`${t(mine ? 'assistant.chat.you' : 'assistant.title')}: ${text}`}
      style={[styles.bubble, mine ? [styles.mine, { backgroundColor: palette.primarySoft, borderColor: palette.primarySoft }] : { borderColor: palette.border }]}
    >
      <Text selectable variant="body">{text}</Text>
    </View>
  )
}

function useFailureMessage(failure: AssistantChatFailure | null): string | null {
  const { t, i18n } = useTranslation()
  if (failure === null) return null
  if (failure === 'unverified') return t('assistant.verifyEmail.body')
  if (failure !== 'allowance') return t(`assistant.failure.${failure}`)
  const time = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? 'en', { hour: 'numeric', minute: '2-digit' }).format(nextAllowanceReset(new Date()))
  return t('assistant.failure.allowance', { time })
}

function ChatFailure({ failure, message }: { failure: AssistantChatFailure; message: string }) {
  if (failure === 'unverified') return <VerifyEmail />
  if (failure === 'allowance') return <Notice message={message} testID="assistant-allowance" />
  return <Notice message={message} testID="assistant-failure" tone="destructive" />
}

/** Allowances are counted per UTC day, so the next one starts at the next UTC midnight. */
export function nextAllowanceReset(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
}

function VerifyEmail() {
  const { t } = useTranslation()
  const resend = useResendVerificationEmail()
  const sent = resend.data?.status === 'sent'
  const failed = !resend.isPending && !sent && (resend.data !== undefined || resend.isError)
  return (
    <Notice
      action={(
        <View style={styles.verify}>
          {sent ? <Text accessibilityRole="alert" variant="meta">{t('transactionOcr.verifyEmail.sent')}</Text> : null}
          {failed ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('transactionOcr.verifyEmail.failed')}</Text> : null}
          <Button
            label={t(sent ? 'transactionOcr.verifyEmail.resend' : 'transactionOcr.verifyEmail.send')}
            loading={resend.isPending}
            onPress={() => resend.mutate()}
            size="sm"
            variant="outline"
          />
        </View>
      )}
      message={t('assistant.verifyEmail.body')}
      testID="assistant-verify-email"
      title={t('assistant.verifyEmail.title')}
    />
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  message: { padding: themeTokens.layout.screenPadding },
  consent: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  chat: { flexGrow: 1, padding: themeTokens.layout.screenPadding },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  point: { flexDirection: 'row', gap: themeTokens.spacing[3] },
  pointText: { flex: 1, gap: themeTokens.spacing[1] },
  turn: { gap: themeTokens.spacing[3] },
  suggestion: { borderWidth: 1, borderRadius: themeTokens.radius.lg, minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center', paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  bubble: { alignSelf: 'flex-start', maxWidth: '90%', borderWidth: 1, borderRadius: themeTokens.radius.lg, paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  mine: { alignSelf: 'flex-end' },
  proposal: { borderWidth: 1, borderRadius: themeTokens.radius.lg },
  working: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  composer: { borderTopWidth: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingVertical: themeTokens.spacing[3] },
  inputRow: { ...pageColumn, flexDirection: 'row', alignItems: 'flex-end', gap: themeTokens.spacing[2] },
  input: { flex: 1, minHeight: themeTokens.touchTarget.minimum, maxHeight: 140, borderRadius: themeTokens.radius.lg, paddingHorizontal: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[2] },
  verify: { alignSelf: 'stretch', alignItems: 'flex-start', gap: themeTokens.spacing[2] },
})
