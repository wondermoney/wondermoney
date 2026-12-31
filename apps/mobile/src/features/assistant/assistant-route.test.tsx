import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { ServerSwitchProvider } from '@/components/providers/server-switch-provider'
import type { StreamOptions } from '@/lib/api/client'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { AssistantRoute } from './assistant-route'
import { nextAllowanceReset } from './assistant-screen'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockStream = jest.fn()
const mockResend = jest.fn()
const mockRuntime = { runtime: { epochId: 5, apiClient: { read: mockRead, stream: mockStream, write: mockWrite } }, blockAccess: jest.fn(), sendVerificationEmail: mockResend }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => mockRuntime }))
const mockRouter = { back: jest.fn(), canGoBack: () => true, push: jest.fn(), replace: jest.fn() }
jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => { mockRouter.replace(href); return null },
  useRouter: () => mockRouter,
}))
let mockOffered = true
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: () => mockOffered, useInstanceKnown: () => true }))

const proposal = {
  id: 7, kind: 'mark_transactions_reviewed', source: 'assistant', status: 'pending', summary: 'Mark 1 transaction as reviewed',
  createdAt: '2026-12-30T10:00:00.000Z', expiresAt: '2027-01-06T10:00:00.000Z', decidedAt: null, failureReason: null, changes: [], unavailableCount: 1,
}

let enabled = true
let aiHidden = false
let client: QueryClient

/** The request in progress: write parts into it, then end it. */
type Reply = { options: StreamOptions; part: (part: unknown) => Promise<void>; end: () => Promise<void>; fail: (error: Error) => Promise<void> }
let replies: Reply[] = []

async function setup({ usesDefaultServer = true } = {}) {
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: 0 } } })
  return render(tree(await initMobileI18n('en'), usesDefaultServer))
}

function tree(i18n: Awaited<ReturnType<typeof initMobileI18n>>, usesDefaultServer: boolean) {
  return (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <ServerSwitchProvider value={{ apiBaseUrl: 'https://money.example.com', switchServer: jest.fn(), usesDefaultServer }}>
          <AssistantRoute />
        </ServerSwitchProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

async function ask(view: Awaited<ReturnType<typeof setup>>, question: string) {
  await fireEvent.changeText(await view.findByTestId('assistant-input'), question)
  await fireEvent.press(view.getByRole('button', { name: 'Send' }))
}

describe('AssistantRoute', () => {
  beforeEach(() => {
    enabled = true
    aiHidden = false
    mockOffered = true
    replies = []
    jest.clearAllMocks()
    mockRead.mockImplementation(async ({ path }: { path: string }) => (
      path === '/v1/user/me/preferences' ? { aiHidden, previewFeatures: false } : { consent: { assistantEnabled: enabled } }
    ))
    mockWrite.mockImplementation(async ({ path }: { path: string }, { body, commit }: { body?: { assistantEnabled: boolean }; commit: (value: unknown) => void }) => {
      const value = path === '/v1/assistant/consent' ? { consent: body } : { proposal: { ...proposal, status: 'applied' } }
      commit(value)
      return value
    })
    mockStream.mockImplementation((_endpoint: unknown, options: StreamOptions) => new Promise<void>((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new ApiError('cancelled')))
      replies.push({
        end: () => act(async () => { options.onChunk('data: {"type":"finish"}\n\n'); resolve() }),
        fail: (error) => act(async () => reject(error)),
        options,
        part: (part) => act(async () => options.onChunk(`data: ${JSON.stringify(part)}\n\n`)),
      })
    }))
  })
  afterEach(() => client.clear())

  it('says what is sent and to whom, and offers no way to ask until the person turns it on', async () => {
    enabled = false
    const view = await setup()
    expect(await view.findByText(/sent to GPT models hosted on Microsoft Azure/)).toBeOnTheScreen()
    expect(view.queryByTestId('assistant-input')).toBeNull()

    await fireEvent.press(view.getByRole('button', { name: 'Turn on assistant' }))
    expect(await view.findByTestId('assistant-input')).toBeOnTheScreen()
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/assistant/consent' }), expect.objectContaining({ body: { assistantEnabled: true } }))
    expect(mockStream).not.toHaveBeenCalled()
  })

  it("does not name the hosted service's provider on another server", async () => {
    enabled = false
    const view = await setup({ usesDefaultServer: false })
    expect(await view.findByText(/chosen by whoever runs this server/)).toBeOnTheScreen()
    expect(view.queryByText(/Azure/)).toBeNull()
  })

  it('shows a reply while it is written, and sends the chat so far with the next question', async () => {
    const view = await setup()
    await ask(view, 'How much on food?')
    expect(view.getByLabelText('Working on it…')).toBeOnTheScreen()
    await replies[0].part({ type: 'text-delta', id: 'a', delta: 'You spent' })
    expect(view.getByText('You spent')).toBeOnTheScreen()
    await replies[0].part({ type: 'text-delta', id: 'a', delta: ' €20.' })
    await replies[0].end()

    await ask(view, 'And last month?')
    const { messages } = replies[1].options.body as { messages: { parts: { text: string }[]; role: string }[] }
    expect(messages.map(({ parts, role }) => [role, parts[0].text])).toEqual([
      ['user', 'How much on food?'], ['assistant', 'You spent €20.'], ['user', 'And last month?'],
    ])
    await replies[1].end()
  })

  it('keeps what was written when stopped, and gives the question back when nothing was', async () => {
    const view = await setup()
    await ask(view, 'First')
    await replies[0].part({ type: 'text-delta', id: 'a', delta: 'Partial' })
    await fireEvent.press(view.getByRole('button', { name: 'Stop' }))
    expect(await view.findByRole('button', { name: 'Send' })).toBeOnTheScreen()
    expect(view.getByText('Partial')).toBeOnTheScreen()

    await ask(view, 'Second')
    await fireEvent.press(view.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(view.getByTestId('assistant-input').props.value).toBe('Second'))
    expect(view.queryByTestId('assistant-failure')).toBeNull()
  })

  it.each([
    [new ApiError('network'), 'assistant-failure', /Check your connection/],
    [new ApiError('auth-session', 401), 'assistant-failure', /Check your connection/],
    [new ApiError('http', 500), 'assistant-failure', /couldn't finish its reply/],
    [new ApiError('demo-forbidden', 403), 'assistant-failure', /turned off in the demo/],
    [new ApiError('ai-allowance-exhausted', 403), 'assistant-allowance', /used today's allowance/],
    [new ApiError('email-verification-required', 403), 'assistant-verify-email', /Verify your email/],
  ])('explains %s and keeps the question', async (error, testID, text) => {
    const view = await setup()
    await ask(view, 'How much on food?')
    await replies[0].fail(error)
    expect(await view.findByTestId(testID)).toBeOnTheScreen()
    expect(view.getByText(text)).toBeOnTheScreen()
    expect(view.getByTestId('assistant-input').props.value).toBe('How much on food?')
  })

  it('leaves a question that got no reply in the chat when the next one is being written', async () => {
    const view = await setup()
    await ask(view, 'First')
    await fireEvent.changeText(view.getByTestId('assistant-input'), 'Next')
    await replies[0].fail(new ApiError('network'))
    expect(await view.findByTestId('assistant-failure')).toBeOnTheScreen()
    expect(view.getByText('First')).toBeOnTheScreen()
    expect(view.getByTestId('assistant-input').props.value).toBe('Next')
  })

  it('says so when a reply ends with nothing in it', async () => {
    const view = await setup()
    await ask(view, 'How much on food?')
    await replies[0].end()
    expect(view.getByTestId('assistant-failure')).toBeOnTheScreen()
    expect(view.getByTestId('assistant-input').props.value).toBe('How much on food?')
  })

  it('reads out each reply once, and what went wrong instead of the reply before it', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const view = await setup()
    await ask(view, 'First')
    await replies[0].part({ type: 'text-delta', id: 'a', delta: 'You spent' })
    await replies[0].part({ type: 'text-delta', id: 'a', delta: ' €20.' })
    await replies[0].end()
    await ask(view, 'Second')
    await replies[1].fail(new ApiError('network'))
    await view.findByTestId('assistant-failure')
    expect(announce.mock.calls).toEqual([['You spent €20.'], [expect.stringMatching(/Check your connection/)]])
    announce.mockRestore()
  })

  it('reads out the part of a reply that arrived and then why it ended, together', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const view = await setup()
    await ask(view, 'How much?')
    await replies[0].part({ type: 'text-delta', id: 'a', delta: 'You spent' })
    await replies[0].fail(new ApiError('network'))
    await view.findByTestId('assistant-failure')
    expect(announce.mock.calls).toEqual([[expect.stringMatching(/^You spent\n.*Check your connection/)]])
    announce.mockRestore()
  })

  it('goes back to the consent page when turned off elsewhere, and repeats nothing when turned on again', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const view = await setup()
    await ask(view, 'First')
    await replies[0].part({ type: 'text-delta', id: 'a', delta: 'Old answer' })
    await replies[0].end()
    await ask(view, 'Second')
    announce.mockClear()
    enabled = false
    await replies[1].fail(new ApiError('http', 403, { serverCode: 'assistant_not_enabled' }))
    await fireEvent.press(await view.findByRole('button', { name: 'Turn on assistant' }))
    expect((await view.findByTestId('assistant-input')).props.value).toBe('Second')
    expect(view.queryByTestId('assistant-failure')).toBeNull()
    expect(announce).not.toHaveBeenCalled()
    announce.mockRestore()
  })

  it('says there is no connection when opened offline, and opens once there is one', async () => {
    const view = await setup()
    await view.findByTestId('assistant-input')
    await view.unmount()
    client.removeQueries({ queryKey: ['assistant-consent'] })
    onlineManager.setOnline(false)
    try {
      const again = await render(tree(await initMobileI18n('en'), true))
      expect(await again.findByText(/Check your connection/)).toBeOnTheScreen()
      await act(async () => onlineManager.setOnline(true))
      expect(await again.findByTestId('assistant-input')).toBeOnTheScreen()
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it('goes back to More on a server without an assistant', async () => {
    mockOffered = false
    const view = await setup()
    expect(mockRouter.replace).toHaveBeenCalledWith('/more')
    expect(view.queryByTestId('assistant-bar')).toBeNull()
    expect(mockRead).not.toHaveBeenCalled()
  })

  it('says a reply was cut short when the server fails in the middle of it', async () => {
    const view = await setup()
    await ask(view, 'How much on food?')
    await replies[0].part({ type: 'text-delta', id: 'a', delta: 'You spent' })
    await replies[0].part({ type: 'error', errorText: 'The assistant could not reach the model.' })
    await replies[0].end()
    expect(view.getByText('You spent')).toBeOnTheScreen()
    expect(view.getByTestId('assistant-failure')).toBeOnTheScreen()
  })

  it('applies a proposed change only when the person says so', async () => {
    const view = await setup()
    await ask(view, 'Mark it reviewed')
    await replies[0].part({ type: 'tool-output-available', toolCallId: 'x', output: { data: { status: 'proposed', proposal } } })
    await replies[0].end()
    expect(view.getByText('Mark 1 transaction as reviewed')).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: 'Apply: Mark 1 transaction as reviewed' }))
    expect(await view.findByText('Applied')).toBeOnTheScreen()
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/assistant/proposals/7/apply' }), expect.anything())
    expect(view.queryByRole('button', { name: /^Apply/ })).toBeNull()
  })

  it('ends the reply in progress when the person leaves', async () => {
    const view = await setup()
    await ask(view, 'How much on food?')
    await view.unmount()
    expect(replies[0].options.signal.aborted).toBe(true)
  })

  it('asks for nothing from the assistant when the person hid AI', async () => {
    aiHidden = true
    const view = await setup()
    expect(await view.findByText(/AI features are hidden/)).toBeOnTheScreen()
    expect(mockRead).not.toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/assistant/consent' }))
  })
})

it('resets the allowance at the next UTC midnight', () => {
  expect(nextAllowanceReset(new Date('2026-12-31T23:30:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z')
})
