import { render, screen } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { SegmentedControl } from './segmented-control'

const options = [
  { value: 'avalanche', label: 'Lawinenmethode' },
  { value: 'snowball', label: 'Schneeballmethode' },
] as const

async function renderControl(props: { scrollable?: boolean } = {}) {
  await render(<SegmentedControl accessibilityLabel="Strategie" onChange={jest.fn()} options={options} testID="switch" value="avalanche" {...props} />)
  return screen.getAllByRole('tab').map((tab) => StyleSheet.flatten(tab.props.style))
}

describe('SegmentedControl', () => {
  it('keeps long labels inside its parent by narrowing the segments', async () => {
    const segments = await renderControl()
    expect(StyleSheet.flatten(screen.getByTestId('switch').props.style)).toMatchObject({ maxWidth: '100%', alignSelf: 'flex-start' })
    for (const segment of segments) expect(segment.flexShrink).toBe(1)
    expect(screen.getByText('Schneeballmethode').props).toMatchObject({ adjustsFontSizeToFit: true, numberOfLines: 1 })
  })

  it('lets a scrollable track grow past the screen', async () => {
    const segments = await renderControl({ scrollable: true })
    expect(StyleSheet.flatten(screen.getByTestId('switch').props.contentContainerStyle).maxWidth).toBeUndefined()
    for (const segment of segments) expect(segment.flexShrink).toBeUndefined()
  })
})
