import { render } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import PortfolioImportPage from '@/app/(app)/portfolio/[portfolioId]/import'
import PortfolioSettingsPage from '@/app/(app)/portfolio/[portfolioId]/settings'
import PortfolioTransactionCreatePage from '@/app/(app)/portfolio/[portfolioId]/transaction-create'
import PortfolioCreatePage from '@/app/(app)/portfolio/create'

const mockRedirect = jest.fn()
const mockForm = jest.fn((): ReactNode => null)
let mockAccess: 'checking' | 'allowed' | 'refused'
jest.mock('expo-router', () => ({ Redirect: ({ href }: { href: string }) => { mockRedirect(href); return null } }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: jest.fn() }) }))
jest.mock('./portfolio-create-route', () => ({ PortfolioCreateRoute: () => mockForm() }))
jest.mock('./portfolio-import-route', () => ({ PortfolioImportRoute: () => mockForm() }))
jest.mock('./portfolio-settings-route', () => ({ PortfolioSettingsRoute: () => mockForm() }))
jest.mock('./portfolio-transaction-create-route', () => ({ PortfolioTransactionCreateRoute: () => mockForm() }))

describe.each([
  ['creating a portfolio', PortfolioCreatePage],
  ['importing trades', PortfolioImportPage],
  ['portfolio settings', PortfolioSettingsPage],
  ['adding a trade', PortfolioTransactionCreatePage],
])('the form for %s, opened by its link', (_form, Page) => {
  beforeEach(() => jest.clearAllMocks())

  it.each([
    ['takes a viewer to the portfolios', 'refused', 0, 1],
    ['waits until the role is known', 'checking', 0, 0],
    ['opens for a member', 'allowed', 1, 0],
  ] as const)('%s', async (_what, access, forms, redirects) => {
    mockAccess = access
    await render(<Page />)
    expect(mockForm).toHaveBeenCalledTimes(forms)
    expect(mockRedirect.mock.calls).toEqual(Array.from({ length: redirects }, () => ['/portfolio']))
  })
})
