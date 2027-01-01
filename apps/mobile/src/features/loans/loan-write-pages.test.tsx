import { render } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import LoanEditPage from '@/app/(app)/loans/[loanId]/edit'
import LoanCreatePage from '@/app/(app)/loans/create'

const mockRedirect = jest.fn()
const mockForm = jest.fn((): ReactNode => null)
let mockAccess: 'checking' | 'allowed' | 'refused'
jest.mock('expo-router', () => ({ Redirect: ({ href }: { href: string }) => { mockRedirect(href); return null } }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: jest.fn() }) }))
jest.mock('./loan-create-route', () => ({ LoanCreateRoute: () => mockForm() }))
jest.mock('./loan-edit-route', () => ({ LoanEditRoute: () => mockForm() }))

describe.each([
  ['adding a loan', LoanCreatePage],
  ['editing a loan', LoanEditPage],
])('the form for %s, opened by its link', (_form, Page) => {
  beforeEach(() => jest.clearAllMocks())

  it.each([
    ['takes a viewer to the loans', 'refused', 0, 1],
    ['waits until the role is known', 'checking', 0, 0],
    ['opens for a member', 'allowed', 1, 0],
  ] as const)('%s', async (_what, access, forms, redirects) => {
    mockAccess = access
    await render(<Page />)
    expect(mockForm).toHaveBeenCalledTimes(forms)
    expect(mockRedirect.mock.calls).toEqual(Array.from({ length: redirects }, () => ['/loans']))
  })
})
