import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { pendingProposalsKey } from '@/features/assistant-proposals/use-assistant-proposals'
import type { ProposalDto } from '@/features/assistant-proposals/proposals-contract'
import { ApiError } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'

import { assistantChatEndpoint, buildChatRequest, createChatStreamReader } from './assistant-contract'
import { assistantConsentKey, isConnectionFailure } from './use-assistant-consent'

export type AssistantMessage = Readonly<{
  id: number
  role: 'assistant' | 'user'
  text: string
  proposals: readonly ProposalDto[]
}>

export type AssistantChatFailure = 'allowance' | 'demo' | 'general' | 'network' | 'unverified'

export function classifyChatFailure(error: unknown): AssistantChatFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'ai-allowance-exhausted') return 'allowance'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'email-verification-required') return 'unverified'
  if (isConnectionFailure(error)) return 'network'
  return 'general'
}

const isEmpty = (reply: AssistantMessage): boolean => !reply.text.trim() && reply.proposals.length === 0

/**
 * One temporary chat, held in memory by the screen: leaving it or signing out ends the reply in
 * progress and forgets everything. A question that got no reply goes back to the input, or stays in
 * the chat when the next one is already being written there.
 */
export function useAssistantChat(language: string) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('The assistant requires an authenticated runtime')
  const queryClient = useQueryClient()
  const [messages, setMessages] = useState<readonly AssistantMessage[]>([])
  const [input, setInputState] = useState('')
  const typed = useRef('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<AssistantChatFailure | null>(null)
  const active = useRef<AbortController | null>(null)
  const nextId = useRef(1)

  useEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  const setInput = useCallback((value: string) => {
    typed.current = value
    setInputState(value)
  }, [])

  const stop = useCallback(() => active.current?.abort(), [])

  const send = async (value: string) => {
    const question = value.trim()
    if (!question || active.current) return
    const controller = new AbortController()
    active.current = controller
    const asked: AssistantMessage = { id: nextId.current++, proposals: [], role: 'user', text: question }
    const replyId = nextId.current++
    let reply: AssistantMessage = { id: replyId, proposals: [], role: 'assistant', text: '' }
    const history = [...messages, asked]
    let finished = false
    let failed = false

    setMessages(history)
    setInput('')
    setFailure(null)
    setBusy(true)

    const showReply = (next: AssistantMessage) => {
      reply = next
      setMessages([...history, next])
    }
    const read = createChatStreamReader((event) => {
      if (event.type === 'text') showReply({ ...reply, text: reply.text + event.text })
      else if (event.type === 'proposal') {
        showReply({ ...reply, proposals: [...reply.proposals, event.proposal] })
        void queryClient.invalidateQueries({ exact: true, queryKey: pendingProposalsKey(runtime.epochId) })
      } else if (event.type === 'error') failed = true
      else finished = true
    })

    let problem: AssistantChatFailure | null = null
    try {
      await runtime.apiClient.stream(assistantChatEndpoint, {
        body: buildChatRequest(history, language),
        onChunk: read,
        signal: controller.signal,
      })
      // A connection that closes early ends without its last part, and a reply can end with
      // nothing to show for it.
      if (failed || !finished || isEmpty(reply)) {
        noteFailure()
        problem = 'general'
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        noteFailure(error)
        problem = classifyChatFailure(error)
        if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
        // Turned off on another device: read the choice again. That brings back the consent page,
        // which says enough.
        if (error instanceof ApiError && error.serverCode === 'assistant_not_enabled') {
          problem = null
          void queryClient.invalidateQueries({ exact: true, queryKey: assistantConsentKey(runtime.epochId) })
        }
      }
    }

    // The screen is gone: nothing left to show.
    if (active.current !== controller) return
    active.current = null
    setBusy(false)
    setFailure(problem)
    if (isEmpty(reply)) {
      const writingNext = typed.current.trim() !== ''
      setMessages(writingNext ? history : messages)
      if (!writingNext) setInput(question)
    }
  }

  return { busy, failure, input, messages, send, setInput, stop }
}
