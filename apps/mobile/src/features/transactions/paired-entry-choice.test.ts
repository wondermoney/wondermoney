import type { TFunction } from 'i18next'
import { Alert, type AlertButton } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { PairedEntryUndecided, withPairedEntryChoice } from './paired-entry-choice'

let t: TFunction
beforeAll(async () => { t = (await initMobileI18n('en')).t })
const undecided = () => new ApiError('http', 409, { serverCode: 'transfer_decision_required' })

/** Answers the question by the button at `index`, as a person tapping it would. */
function answerWith(index: number) {
  const seen: { buttons: AlertButton[]; message?: string | null }[] = []
  jest.spyOn(Alert, 'alert').mockImplementation((_title, message, buttons = []) => {
    seen.push({ buttons, message })
    buttons[index]?.onPress?.()
  })
  return seen
}

describe('withPairedEntryChoice', () => {
  afterEach(() => { jest.restoreAllMocks() })

  it('asks nothing when the server does not', async () => {
    const seen = answerWith(1)
    await expect(withPairedEntryChoice(t, async (choice) => choice ?? 'saved')).resolves.toBe('saved')
    await expect(withPairedEntryChoice(t, () => Promise.reject(new ApiError('http', 409, { serverCode: 'transfer_matching_busy' })))).rejects.toMatchObject({ serverCode: 'transfer_matching_busy' })
    expect(seen).toHaveLength(0)
  })

  it.each([[1, 'keep'], [2, 'delete']] as const)('sends the request again with the answer (button %i: %s)', async (button, choice) => {
    const seen = answerWith(button)
    const save = jest.fn((answer?: string) => (answer ? Promise.resolve(answer) : Promise.reject(undecided())))
    await expect(withPairedEntryChoice(t, save)).resolves.toBe(choice)
    expect(save.mock.calls).toEqual([[], [choice]])
    expect(seen).toHaveLength(1)
    // Only deleting looks like deleting.
    expect(seen[0]?.buttons.map((option) => option.style ?? 'default')).toEqual(['cancel', 'default', 'destructive'])
  })

  it('names the amount of a single payment, and speaks of several without one', async () => {
    const seen = answerWith(1)
    const save = (answer?: string) => (answer ? Promise.resolve(answer) : Promise.reject(undecided()))
    await withPairedEntryChoice(t, save, '€50.00')
    await withPairedEntryChoice(t, save)
    expect(seen.map(({ message }) => message)).toEqual([
      'An incoming entry was added for this transfer of €50.00. If you keep it, it counts as income.',
      expect.stringContaining('these transfers'),
    ])
  })

  it('sends nothing more when it is closed without an answer', async () => {
    answerWith(0)
    const save = jest.fn(() => Promise.reject(undecided()))
    await expect(withPairedEntryChoice(t, save)).rejects.toBeInstanceOf(PairedEntryUndecided)
    expect(save).toHaveBeenCalledTimes(1)
  })
})
