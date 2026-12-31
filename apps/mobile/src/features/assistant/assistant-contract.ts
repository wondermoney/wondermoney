import { z } from 'zod'

import { proposalSchema, type ProposalDto } from '@/features/assistant-proposals/proposals-contract'
import type { StreamEndpoint } from '@/lib/api/client'
import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

const consentSchema = z.object({ consent: z.object({ assistantEnabled: z.boolean() }) })

export type AssistantConsentDto = z.infer<typeof consentSchema>

/** Whether the person turned the assistant on. Stored on the account, so web and the app share it. */
export const assistantConsentEndpoint = readEndpoint({ method: 'GET', path: '/v1/assistant/consent', schema: consentSchema })

export const updateAssistantConsentEndpoint = writeEndpoint({ method: 'POST', path: '/v1/assistant/consent', schema: consentSchema })

export const assistantChatEndpoint: StreamEndpoint = { method: 'POST', path: '/v1/assistant/chat' }

/** The API's limits on one chat request (`assistantChatSchema`). */
export const MAX_MESSAGE_LENGTH = 4_000
export const MAX_MESSAGES = 50

export type ChatTurn = Readonly<{ role: 'assistant' | 'user'; text: string }>

/**
 * The request body. A long chat sends only its latest messages and a long reply only its start,
 * because the API refuses the whole request over either limit.
 */
export function buildChatRequest(turns: readonly ChatTurn[], language: string) {
  return {
    locale: language.split('-')[0],
    messages: turns
      .map(({ role, text }) => ({ role, text: text.trim().slice(0, MAX_MESSAGE_LENGTH).trim() }))
      .filter(({ text }) => text.length > 0)
      .slice(-MAX_MESSAGES)
      .map(({ role, text }) => ({ parts: [{ text, type: 'text' as const }], role })),
  }
}

export type ChatStreamEvent =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'proposal'; proposal: ProposalDto }>
  | Readonly<{ type: 'error' }>
  | Readonly<{ type: 'finish' }>

const partSchema = z.object({
  type: z.string(),
  delta: z.string().optional().catch(undefined),
  output: z.unknown().optional(),
})

const proposedOutputSchema = z.object({ data: z.object({ status: z.literal('proposed'), proposal: proposalSchema }) })

/**
 * Reads the chat's event stream (the AI SDK's UI message stream: one JSON part per `data:` line)
 * from text that arrives cut anywhere. Parts this build doesn't show, such as a tool that started
 * or a kind a newer server adds, are skipped.
 */
export function createChatStreamReader(onEvent: (event: ChatStreamEvent) => void) {
  let pending = ''
  let hasText = false
  let newBlock = false

  const readLine = (line: string) => {
    if (!line.startsWith('data:')) return
    let json: unknown
    try {
      json = JSON.parse(line.slice(5))
    } catch {
      // `[DONE]`, which closes the stream.
      return
    }
    const part = partSchema.safeParse(json)
    if (!part.success) return
    const { delta, output, type } = part.data
    if (type === 'text-start') newBlock = hasText
    else if (type === 'text-delta' && delta) {
      // The text before and after a tool call are separate blocks.
      onEvent({ type: 'text', text: newBlock ? `\n\n${delta}` : delta })
      hasText = true
      newBlock = false
    } else if (type === 'tool-output-available') {
      const proposed = proposedOutputSchema.safeParse(output)
      if (proposed.success) onEvent({ type: 'proposal', proposal: proposed.data.data.proposal })
    } else if (type === 'error' || type === 'abort') onEvent({ type: 'error' })
    else if (type === 'finish') onEvent({ type: 'finish' })
  }

  return (chunk: string) => {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) readLine(line.trimEnd())
  }
}
