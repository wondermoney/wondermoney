import { render } from '@testing-library/react-native'

import { BoxedInput } from './boxed-input'
import { FormTextRow } from './form-row'

jest.mock('react-native/Libraries/Utilities/Platform', () => ({ __esModule: true, default: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.native ?? options.default } }))

// By default iOS drops the words that do not fit: "Pay off the credit card" read "Pay off the".
describe('a text wider than its field on iOS', () => {
  it('ends in dots in a form row and in a box', async () => {
    const view = await render(<><FormTextRow label="Name" testID="row" /><BoxedInput testID="box" /></>)
    for (const id of ['row', 'box']) expect(view.getByTestId(id).props.lineBreakModeIOS).toBe('tail')
  })

  it('wraps in a field of several lines', async () => {
    const view = await render(<><FormTextRow label="Note" multiline testID="row" /><BoxedInput multiline testID="box" /></>)
    for (const id of ['row', 'box']) expect(view.getByTestId(id).props.lineBreakModeIOS).toBeUndefined()
  })
})
