import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import type { AuthEpochId, ProductRuntime } from '@/components/providers/product-runtime-provider'
import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { HouseholdJoinGuide } from './household-join-guide'

jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))

const scope = 'a'.repeat(64)
const viewer = { joinScope: scope, role: 'viewer', hasAccounts: false }
const setup = async (read: jest.Mock) => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient()
  const runtime: ProductRuntime = {
    epochId: 1 as AuthEpochId,
    principalId: 'synthetic',
    apiClient: { read, readRaw: jest.fn(), stream: jest.fn(), write: jest.fn() },
  }
  const follow = jest.fn()
  const dismiss = jest.fn()
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <HouseholdJoinGuide runtime={runtime} scope={scope} onDismiss={dismiss} onFollow={follow} />
      </I18nextProvider>
    </QueryClientProvider>,
  )
  return { view, t: i18n.t.bind(i18n), follow, dismiss }
}

describe('after accepting a household invitation', () => {
  beforeEach(() => jest.clearAllMocks())

  it('lets a viewer without accounts see members, recording no details of their access', async () => {
    const { view, t, follow } = await setup(jest.fn().mockResolvedValue(viewer))
    expect(await view.findByText(t('household.guide.empty'))).toBeOnTheScreen()
    expect(view.queryByText(t('household.guide.accounts'))).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: t('household.guide.members') }))
    await waitFor(() => expect(follow).toHaveBeenCalledWith('/settings/household'))
    expect((captureAnalyticsEvent as jest.Mock).mock.calls).toEqual([
      ['in_app_nudge_interacted', { action: 'clicked', nudge: 'household_join' }],
    ])
  })

  it('opens accounts after rechecking the same membership', async () => {
    const read = jest.fn().mockResolvedValue({ ...viewer, role: 'admin', hasAccounts: true })
    const { view, t, follow } = await setup(read)
    await fireEvent.press(await view.findByRole('button', { name: t('household.guide.accounts') }))
    await waitFor(() => expect(follow).toHaveBeenCalledWith('/accounts'))
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('drops the step if the person switches households before opening it', async () => {
    const read = jest.fn().mockResolvedValueOnce(viewer).mockResolvedValue({ ...viewer, joinScope: 'b'.repeat(64) })
    const { view, t, follow, dismiss } = await setup(read)
    await fireEvent.press(await view.findByRole('button', { name: t('household.guide.members') }))
    await waitFor(() => expect(dismiss).toHaveBeenCalled())
    expect(follow).not.toHaveBeenCalled()
    expect(captureAnalyticsEvent).not.toHaveBeenCalled()
  })

  it('skips without measuring an action', async () => {
    const { view, t, dismiss, follow } = await setup(jest.fn().mockResolvedValue(viewer))
    await view.findByText(t('household.guide.title'))
    await fireEvent.press(view.getByRole('button', { name: t('household.guide.skip') }))
    expect(dismiss).toHaveBeenCalled()
    expect(follow).not.toHaveBeenCalled()
    expect(captureAnalyticsEvent).not.toHaveBeenCalled()
  })
})
