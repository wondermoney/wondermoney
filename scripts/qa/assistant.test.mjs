import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixtureStorage } from './fixtures.mjs'
import { answer, startAssistantModel } from './fixtures/assistant-model.mjs'
import { moneyPlan } from './fixtures/plan.mjs'

test('the scripted model answers, or searches and then proposes one reviewed payment', () => {
  const ask = (content) => ({ role: 'user', content })
  const tool = (data) => ({ role: 'tool', content: JSON.stringify({ data }) })
  assert.match(answer([ask('Summarize this month')]).text, /€30\.00/)
  assert.deepEqual(answer([ask('Mark it as reviewed')]), { tool: 'search_transactions', input: {} })
  assert.deepEqual(answer([ask('Mark it as reviewed'), tool({ transactions: [{ id: 207 }] })]), {
    tool: 'propose_mark_transactions_reviewed',
    input: { transactionIds: [207] },
  })
  assert.match(answer([tool({ status: 'proposed', proposal: { id: 1 } })]).text, /until you apply/)
  // Nothing found: it must still end instead of calling tools for ever.
  assert.ok(answer([tool({ transactions: [] })]).text)
})

test('the scripted model streams on loopback and stops with its stack', async () => {
  const model = await startAssistantModel({ pace: 0 })
  assert.match(model.env.AI_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
  const url = model.env.AI_BASE_URL + '/chat/completions'
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'Summarize' }] })
  const text = await (await fetch(url, { method: 'POST', body })).text()
  assert.ok(text.endsWith('data: [DONE]\n\n'))
  assert.ok(text.split('data: ').length > 10)
  await model.stop()
  await assert.rejects(fetch(url, { method: 'POST', body }))
})

test('the assistant fixture starts with one payment to review and the assistant still off', async () => {
  const [entry, ...others] = moneyPlan('assistant', new Date('2027-01-01T22:00:00Z')).entries
  assert.deepEqual([entry.amount, entry.reviewed, others.length], [-30, false, 0])
  const responses = {
    '/v1/account': { accounts: [{ accountKey: 1, myAccess: 'owner' }] },
    '/v1/instance': { features: { ai: { assistant: true } } },
    '/v1/assistant/consent': { consent: { assistantEnabled: false } },
  }
  const check = () => fixtureStorage('assistant', { cookies: [], read: async (path) => responses[path] })
  await check()
  responses['/v1/assistant/consent'].consent.assistantEnabled = true
  await assert.rejects(check(), /not turned on/)
})
