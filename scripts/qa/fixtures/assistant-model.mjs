import { createServer } from 'node:http'
import { once } from 'node:events'
import timers from 'node:timers/promises'

export const assistantModel = 'qa-scripted'
const reply =
  'You spent €30.00 this month, all of it at Corner shop. It is not reviewed yet, so I can propose marking it as reviewed.'
const proposed = 'I proposed marking that payment as reviewed. Nothing changes until you apply it.'

/** What the scripted model says next: text, or a call to one of the API's own tools. */
export function answer(messages) {
  const last = messages.at(-1)
  const text = JSON.stringify(last?.content ?? '')
  if (last?.role === 'user') return /reviewed/i.test(text) ? { tool: 'search_transactions', input: {} } : { text: reply }
  const id = Number(/\\*"id\\*":\s*(\d+)/.exec(text)?.[1])
  // The proposal's own result also holds ids. Only the search is followed by another tool.
  if (id && !/proposed/.test(text))
    return { tool: 'propose_mark_transactions_reviewed', input: { transactionIds: [id] } }
  return { text: proposed }
}

/**
 * A stand-in for an OpenAI-compatible model on loopback, so the assistant's real API, tools and
 * stream run without a provider or a key. It only knows the scripted answers above, and writes
 * them a few words at a time, as a model does.
 */
export async function startAssistantModel({ pace = 60 } = {}) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end()
    let body = ''
    for await (const chunk of req) body += chunk
    const next = answer(JSON.parse(body).messages)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta, finish_reason = null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'qa',
            object: 'chat.completion.chunk',
            created: 0,
            model: assistantModel,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      )
    send({ role: 'assistant', content: '' })
    if (next.tool) {
      const call = { name: next.tool, arguments: JSON.stringify(next.input) }
      send({ tool_calls: [{ index: 0, id: 'call_' + next.tool, type: 'function', function: call }] })
      send({}, 'tool_calls')
    } else {
      for (const word of next.text.match(/\S+\s*/g)) {
        if (res.destroyed) return
        send({ content: word })
        await timers.setTimeout(pace)
      }
      send({}, 'stop')
    }
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    env: {
      AI_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1',
      AI_MODEL_ASSISTANT: assistantModel,
    },
    stop: async () => {
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}
