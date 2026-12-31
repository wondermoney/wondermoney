import { buildChatRequest, createChatStreamReader, MAX_MESSAGE_LENGTH, MAX_MESSAGES, type ChatStreamEvent } from './assistant-contract'

const proposal = {
  id: 7, kind: 'mark_transactions_reviewed', source: 'assistant', status: 'pending', summary: 'Mark 1 transaction as reviewed',
  createdAt: '2026-12-30T10:00:00.000Z', expiresAt: '2027-01-06T10:00:00.000Z', decidedAt: null, failureReason: null, changes: [], unavailableCount: 1,
}

const sse = (...parts: unknown[]) => parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('') + 'data: [DONE]\n\n'

function readIn(size: number, text: string): ChatStreamEvent[] {
  const events: ChatStreamEvent[] = []
  const read = createChatStreamReader((event) => events.push(event))
  for (let at = 0; at < text.length; at += size) read(text.slice(at, at + size))
  return events
}

const textOf = (events: ChatStreamEvent[]) => events.map((event) => event.type === 'text' ? event.text : '').join('')

describe('createChatStreamReader', () => {
  const stream = sse(
    { type: 'start' },
    { type: 'text-start', id: 'a' },
    { type: 'text-delta', id: 'a', delta: 'Looking' },
    { type: 'text-end', id: 'a' },
    { type: 'tool-output-available', toolCallId: 'x', output: { data: { status: 'proposed', proposal } } },
    { type: 'tool-output-available', toolCallId: 'y', output: { data: { status: 'refused', reason: 'ai_hidden' } } },
    { type: 'data-from-a-newer-server', data: 1 },
    { type: 'text-start', id: 'b' },
    { type: 'text-delta', id: 'b', delta: 'Done:' },
    { type: 'text-delta', id: 'b', delta: '\n€20' },
    { type: 'finish' },
  )

  it.each([1, 7, 100_000])('reads the reply and its proposal from chunks of %d characters', (size) => {
    const events = readIn(size, stream)
    expect(textOf(events)).toBe('Looking\n\nDone:\n€20')
    expect(events.filter(({ type }) => type === 'proposal')).toEqual([{ type: 'proposal', proposal: expect.objectContaining({ id: 7 }) }])
    expect(events.at(-1)).toEqual({ type: 'finish' })
  })

  it('reports a failure the server sends inside the stream', () => {
    expect(readIn(50, sse({ type: 'start' }, { type: 'error', errorText: 'The assistant could not reach the model.' }))).toEqual([{ type: 'error' }])
  })
})

describe('buildChatRequest', () => {
  it('stays inside the limits the API refuses a request over', () => {
    const turns = Array.from({ length: MAX_MESSAGES + 5 }, (_, index) => ({ role: 'user' as const, text: `question ${index}` }))
    const { locale, messages } = buildChatRequest([...turns, { role: 'assistant', text: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) }, { role: 'assistant', text: ' ' }], 'pt-PT')
    expect(locale).toBe('pt')
    expect(messages).toHaveLength(MAX_MESSAGES)
    expect(messages.at(-1)?.parts[0].text).toHaveLength(MAX_MESSAGE_LENGTH)
    expect(messages.at(-2)?.parts[0].text).toBe(`question ${MAX_MESSAGES + 4}`)
  })
})
