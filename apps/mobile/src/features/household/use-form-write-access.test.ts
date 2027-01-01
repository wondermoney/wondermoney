import { renderHook } from '@testing-library/react-native'

import { useFormWriteAccess } from './use-form-write-access'

let mockRule: { access: string; demo: boolean }
jest.mock('./use-write-access', () => ({ useHouseholdWriteAccess: () => mockRule }))

async function accessThrough(...rules: (typeof mockRule)[]) {
  mockRule = rules[0]!
  const { result, rerender } = await renderHook(() => useFormWriteAccess())
  const given: string[] = [result.current]
  for (const rule of rules.slice(1)) {
    mockRule = rule
    await rerender(undefined)
    given.push(result.current)
  }
  return given
}

const may = (access: string, demo = false) => ({ access, demo })

it('keeps a form open when a refresh says the person may only view now', async () => {
  expect(await accessThrough(may('checking'), may('allowed'), may('refused'))).toEqual(['checking', 'allowed', 'allowed'])
})

it('opens none for someone who could only view when it was asked for', async () => {
  expect(await accessThrough(may('checking'), may('refused'), may('refused'))).toEqual(['checking', 'refused', 'refused'])
})

it('opens one for a viewer who was let in since', async () => {
  expect(await accessThrough(may('refused'), may('allowed'))).toEqual(['refused', 'allowed'])
})

it('never keeps one for the demo account, even when it is known to be the demo late', async () => {
  expect(await accessThrough(may('allowed'), may('refused', true))).toEqual(['allowed', 'refused'])
})
