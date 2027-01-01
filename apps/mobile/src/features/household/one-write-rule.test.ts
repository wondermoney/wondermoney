import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = join(__dirname, '..', '..')
/** What a screen would need to work out by itself whether this person may change things. */
const ROLE = /viewerRole|['"]viewer['"]|useIsDemoAccount/

it('leaves deciding on writing to useHouseholdWriteAccess: nothing else reads the role for it', () => {
  const readers = readdirSync(src, { encoding: 'utf8', recursive: true })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.includes('__tests__'))
    .filter((file) => ROLE.test(readFileSync(join(src, file), 'utf8')))
    .sort()
  // To show or hide a change, ask useHouseholdWriteAccess; in a form, useFormWriteAccess. A file
  // belongs on this list only when it reads the role for something else, as said beside it.
  expect(readers).toEqual([
    'features/accounts/account-detail-route.tsx', // whether a prompt fits: needs a confirmed role
    'features/accounts/account-sharing-contract.ts', // what each of the others may be given
    'features/accounts/account-sharing-section.tsx', // the same
    'features/household/household-contract.ts', // the roles there are
    'features/household/household-join-screen.tsx', // the role an invitation gives
    'features/household/member-attribution.ts', // names the role for the files here
    'features/household/use-write-access.ts', // the rule
    'features/navigation/demo-banner.tsx', // names the demo account
    'features/net-worth/net-worth-route.tsx', // whether Home's review prompts fit
    'features/onboarding/first-action-screen.tsx', // 'viewer' is the name of a text
    'features/transactions/transactions-route.tsx', // whether the weekly review still fits
    'lib/auth/household-invite-validation.ts', // the role an invitation gives
  ])
})
