import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type Href, Redirect, useRouter } from 'expo-router'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { mapProposal } from '@/features/assistant-proposals/proposals-view-model'
import type { ProposalDecision } from '@/features/assistant-proposals/proposals-contract'
import { classifyProposalDecisionFailure, type ProposalDecisionFailure, useDecideProposal } from '@/features/assistant-proposals/use-assistant-proposals'
import { useAiHiddenPreferenceState } from '@/features/preferences/use-ai-hidden'
import { ApiError } from '@/lib/api/errors'
import { useConfirmedFeature, useInstanceKnown } from '@/lib/server/use-instance'

import { AssistantScreen, type AssistantScreenState } from './assistant-screen'
import { useAssistantChat } from './use-assistant-chat'
import { useAssistantConsent } from './use-assistant-consent'

export function AssistantRoute() {
  const known = useInstanceKnown()
  const offered = useConfirmedFeature((features) => features.ai.assistant)
  // A link can open this page on a server that has no assistant.
  if (known && !offered) return <Redirect href={'/more' as Href} />
  return <OfferedAssistant />
}

function OfferedAssistant() {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const router = useRouter()
  const onDefaultServer = useServerSwitch()?.usesDefaultServer ?? true
  const ai = useAiHiddenPreferenceState()
  const consent = useAssistantConsent({ enabled: ai.known && !ai.hidden })
  const chat = useAssistantChat(locale)
  const decide = useDecideProposal()
  const [decisions, setDecisions] = useState<Readonly<Record<number, ProposalDecision>>>({})
  const [deciding, setDeciding] = useState<number | null>(null)
  const [decisionFailure, setDecisionFailure] = useState<{ failure: ProposalDecisionFailure; proposalId: number } | null>(null)

  let state: AssistantScreenState
  if (ai.hidden) state = 'ai-hidden'
  else if (consent.loadFailure) state = 'error'
  else if (consent.enabled === undefined) state = 'loading'
  else state = consent.enabled ? 'chat' : 'consent'

  const close = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/more' as Href)
  }

  const run = (proposalId: number, decision: ProposalDecision) => {
    if (deciding !== null) return
    setDeciding(proposalId)
    setDecisionFailure(null)
    decide.mutate({ proposalId, decision }, {
      onError: (error) => setDecisionFailure({ failure: classifyProposalDecisionFailure(error), proposalId }),
      onSettled: () => setDeciding(null),
      onSuccess: () => setDecisions((current) => ({ ...current, [proposalId]: decision })),
    })
  }

  let consentFailure: 'demo' | 'general' | null = null
  if (consent.saveError) consentFailure = consent.saveError instanceof ApiError && consent.saveError.code === 'demo-forbidden' ? 'demo' : 'general'

  return (
    <AssistantScreen
      busy={chat.busy}
      consentFailure={consentFailure}
      consentSaving={consent.isSaving}
      failure={chat.failure}
      input={chat.input}
      loadFailure={consent.loadFailure}
      messages={chat.messages.map(({ proposals, ...message }) => ({
        ...message,
        proposals: proposals.map((proposal) => ({
          decision: decisions[proposal.id] ?? null,
          failure: decisionFailure?.proposalId === proposal.id ? decisionFailure.failure : null,
          item: mapProposal(proposal, t, locale),
        })),
      }))}
      onApply={(proposalId) => run(proposalId, 'apply')}
      onChangeInput={chat.setInput}
      onClose={close}
      onDismiss={(proposalId) => run(proposalId, 'reject')}
      onEnable={() => consent.setEnabled(true)}
      onRetry={() => void consent.refetch()}
      onSend={(question) => void chat.send(question)}
      onStop={chat.stop}
      pendingProposalId={deciding}
      provider={onDefaultServer ? 'hosted' : 'other'}
      state={state}
    />
  )
}
