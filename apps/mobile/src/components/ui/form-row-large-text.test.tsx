import { render } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { FormRow } from './form-row'

let mockFontScale = 1
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ fontScale: mockFontScale, height: 800, scale: 3, width: 360 }) }))

const styleOf = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>
const show = (props: Partial<React.ComponentProps<typeof FormRow>> = {}) => render(<FormRow label="Field for condition 1" onPress={jest.fn()} testID="row" value="Description" {...props} />)

describe('a choice in a form', () => {
  afterEach(() => { mockFontScale = 1 })

  // Beside the label at 1.5 times the text size, there is no room for "Description" on a phone: it broke in two.
  it.each([1.15, 1.3, 1.5])('moves the value under the label when they do not fit side by side at text size %d', async (scale) => {
    mockFontScale = scale
    const view = await show()
    expect(styleOf(view.getByTestId('row')).flexWrap).toBe('wrap')
    // As wide as its text, not what the label leaves, so that it wraps as a whole.
    expect(styleOf(view.getByText('Description'))).toMatchObject({ flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%' })
  })

  it('moves the mark with its value', async () => {
    mockFontScale = 1.5
    const view = await show({ valueLeading: <></> })
    expect(styleOf(view.getByText('Description').parent!)).toMatchObject({ flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%' })
  })

  // German's "Originalbeschreibung" lost its last letter to a second line at the normal size.
  it('moves a single word under the label at any size', async () => {
    const view = await show({ value: 'Originalbeschreibung' })
    // Rows that wrap start at the top of the row's 56 pt unless told otherwise.
    expect(styleOf(view.getByTestId('row'))).toMatchObject({ flexWrap: 'wrap', alignContent: 'center' })
  })

  it('keeps a value of several words beside the label at the normal size', async () => {
    const view = await show({ value: 'does not contain' })
    expect(styleOf(view.getByTestId('row')).flexWrap).toBeUndefined()
    expect(styleOf(view.getByText('does not contain')).flex).toBe(1)
  })
})
