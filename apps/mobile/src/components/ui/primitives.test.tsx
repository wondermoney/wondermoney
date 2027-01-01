import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Dimensions, StyleSheet, View } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { Amount } from './amount'
import { Badge } from './badge'
import { Banner } from './banner'
import { Button } from './button'
import { Card, StatCard } from './card'
import { fieldFrame, rowFocus } from './field-frame'
import { List, ListRow } from './list-row'
import { PreviewCard } from './preview-card'
import { SegmentedControl } from './segmented-control'
import { EmptyState, Section } from './section'

const palette = themeTokens.colors.light

async function renderLocalised(node: React.ReactElement) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

describe('Shared layout', () => {
  it('uses the section hairline and leaves open sections unruled', async () => {
    const view = await render(
      <>
        <Section testID="ruled" title="Accounts" variant="ruled">{null}</Section>
        <Section testID="open" title="Transactions" variant="open">{null}</Section>
        <Card testID="data">{null}</Card>
        <Card testID="standalone" density="standalone">{null}</Card>
      </>,
    )
    const style = (id: string) => StyleSheet.flatten(view.getByTestId(id).props.style)
    expect(style('ruled')).toMatchObject({ borderTopWidth: 1, borderTopColor: palette.border, paddingTop: 24, gap: 24 })
    expect(style('open').borderTopWidth).toBeUndefined()
    expect(style('data')).toMatchObject({ borderWidth: 1, borderColor: palette.border, padding: 16 })
    expect(style('standalone').padding).toBe(24)
  })

  it('draws focus outside the field without changing its size or hiding validation', () => {
    for (const colors of Object.values(themeTokens.colors)) {
      expect(fieldFrame(colors, false, false)).toMatchObject({ borderWidth: 1, borderColor: colors.input, outlineWidth: 0 })
      expect(fieldFrame(colors, true, false)).toMatchObject({ borderWidth: 1, outlineWidth: 1, outlineColor: colors.ring })
      expect(rowFocus(colors)).toMatchObject({ outlineColor: colors.ring, outlineOffset: -2, outlineWidth: 2 })
      expect(rowFocus(colors, true).outlineColor).toBe(colors.destructiveText)
      expect(fieldFrame(colors, true, true)).toMatchObject({ borderWidth: 1, outlineColor: colors.destructiveText, borderColor: colors.destructiveText })
    }
  })
})

describe('StatCard', () => {
  it('leaves the headline figure in foreground ink', async () => {
    const view = await renderLocalised(<StatCard currency="EUR" label="Net worth" locale="en" value={-12000} />)
    // The previous implementation took a `tone` prop and painted the value red
    // or green. A balance is not a status.
    expect(StyleSheet.flatten(view.getByLabelText(/12[.,]000/).props.style).color).toBe(palette.foreground)
  })

  it('derives the delta direction from the delta, not from optimism', async () => {
    // The previous implementation painted every `delta` with the positive
    // colour, so a loss rendered green.
    const down = await renderLocalised(
      <StatCard currency="EUR" delta={-250} label="Net worth" locale="en" value={12000} />,
    )
    expect(StyleSheet.flatten(down.getByLabelText(/250/).props.style).color).toBe(palette.destructiveText)

    const up = await renderLocalised(<StatCard currency="EUR" delta={250} label="Net worth" locale="en" value={12000} />)
    expect(StyleSheet.flatten(up.getByLabelText(/250/).props.style).color).toBe(palette.successText)
  })

  it('carries a comparison beside the headline figure', async () => {
    const view = await renderLocalised(
      <StatCard
        comparison={{ label: 'Last month', value: 11556.34 }}
        currency="EUR"
        label="Gross volume"
        locale="en"
        value={12198.72}
      />,
    )
    expect(view.getByText('Last month')).toBeTruthy()
    expect(view.getByLabelText(/11[.,]556/)).toBeTruthy()
  })

  it('withholds a comparison it cannot make honestly', async () => {
    const view = await renderLocalised(
      <StatCard comparison={{ label: 'Last month', value: null }} currency="EUR" label="Total" locale="en" value={10} />,
    )
    expect(view.queryByText('Last month')).toBeNull()
  })
})

describe('Badge', () => {
  it('states the status as a word, with its own foreground', async () => {
    const view = await render(<Badge label="Overdue" tone="destructive" />)
    const label = view.getByText('Overdue')

    expect(StyleSheet.flatten(label.props.style).color).toBe(palette.destructiveForeground)
  })
})

describe('Banner', () => {
  it('uses the quiet register — semantic ink and border on the plain surface', async () => {
    const view = await render(<Banner message="We could not refresh two accounts." title="Out of date" tone="warning" />)
    const surface = view.getByRole('summary')
    const style = StyleSheet.flatten(surface.props.style)

    // No surface tint: a `-text` token on a 5% fill of its own hue measured
    // under 4.5:1 on the web half, and at 10% all three semantic tones failed.
    expect(style.backgroundColor).toBe(palette.card)
    expect(style.borderColor).toBe(palette.warningText)
  })

  it('announces a destructive banner as an alert', async () => {
    const view = await render(<Banner message="Sync failed." tone="destructive" />)
    expect(view.getByRole('alert')).toBeTruthy()
  })
})

describe('ListRow', () => {
  it('stacks facts in a left column with the figure right-aligned', async () => {
    const view = await renderLocalised(
      <List>
        <ListRow
          figure={<Amount currency="EUR" locale="en" value={-11.51} />}
          meta={['Bank One · Current account', 'Mar 7']}
          title="Supermarket"
        />
      </List>,
    )

    expect(view.getByText('Supermarket')).toBeTruthy()
    expect(view.getByText('Bank One · Current account')).toBeTruthy()
    expect(view.getByText('Mar 7')).toBeTruthy()
  })

  it('drops absent meta lines rather than rendering blanks', async () => {
    const view = await render(<ListRow meta={['Bank One', null, undefined]} title="Supermarket" />)
    expect(view.queryByText('')).toBeNull()
    expect(view.getByText('Bank One')).toBeTruthy()
  })

  it.each([[1, 1], [1.3, 1], [2, undefined]])('lets a long name take a second line beside its figure, and at text size %d no more than %s meta line', async (fontScale, metaLines) => {
    const window = Dimensions.get('window')
    await act(async () => { Dimensions.set({ window: { ...window, fontScale } } as never) })
    try {
      const meta = 'A very long institution name that would otherwise wrap'
      const view = await render(<ListRow meta={[meta]} title="Mensualité du prêt" />)
      expect(view.getByText('Mensualité du prêt').props.numberOfLines).toBe(2)
      expect(view.getByText(meta).props.numberOfLines).toBe(metaLines)
    } finally {
      await act(async () => { Dimensions.set({ window } as never) })
    }
  })

  it('puts a badge that does not fit beside the name under it, so the name keeps its width', async () => {
    const view = await render(<ListRow badge={<View testID="badge" />} title="ActivoBank Current Account" />)
    expect(StyleSheet.flatten(view.getByTestId('badge').parent?.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
  })

  it('keeps an inline action independent of a pressable row', async () => {
    const open = jest.fn()
    const edit = jest.fn()
    const view = await render(<ListRow actions={<Button label="Edit" onPress={edit} />} onPress={open} title="Supermarket" />)
    const row = view.getByRole('button', { name: 'Supermarket' })
    const action = view.getByRole('button', { name: 'Edit' })

    expect(row).not.toContainElement(action)
    expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(themeTokens.touchTarget.minimum)
    await fireEvent.press(action)
    expect(edit).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
  })

  it('meets the touch target when it is interactive', async () => {
    const onPress = jest.fn()
    const view = await render(<ListRow onPress={onPress} title="Supermarket" />)
    const row = view.getByRole('button', { name: 'Supermarket' })

    expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(themeTokens.touchTarget.wcagFloor)
    fireEvent.press(row)
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})

describe('SegmentedControl', () => {
  const options = [
    { label: 'Month', value: 'month' },
    { label: '30 days', value: '30-days' },
  ] as const

  it('lifts the selected segment onto the canvas, as web Tabs does, with no accent', async () => {
    const view = await render(
      <SegmentedControl accessibilityLabel="Period" onChange={jest.fn()} options={options} value="month" />,
    )

    const style = (name: string) => StyleSheet.flatten(view.getByLabelText(name).props.style)
    expect(style('Month').backgroundColor).toBe(palette.background)
    expect(style('30 days').backgroundColor).toBe('transparent')
    // The track is the muted surface; no per-segment borders.
    expect(StyleSheet.flatten(view.getByLabelText('Period').props.style).backgroundColor).toBe(palette.muted)
  })

  it('stays 44pt to the finger even though it draws at 32', async () => {
    // The compact chip is only safe because `hitSlop` makes up the difference.
    // If someone "tidies up" the hitSlop, this is what catches it.
    const view = await render(
      <SegmentedControl accessibilityLabel="Period" onChange={jest.fn()} options={options} value="month" />,
    )
    const chip = view.getByLabelText('Month')
    const drawn = StyleSheet.flatten(chip.props.style).minHeight as number
    const slop = chip.props.hitSlop as { top: number; bottom: number }

    expect(drawn + slop.top + slop.bottom).toBeGreaterThanOrEqual(themeTokens.touchTarget.minimum)
  })

  it('announces selection rather than leaving it to colour', async () => {
    const onChange = jest.fn()
    const view = await render(
      <SegmentedControl accessibilityLabel="Period" onChange={onChange} options={options} value="month" />,
    )

    expect(view.getByLabelText('Month').props.accessibilityState).toMatchObject({ selected: true })
    expect(view.getByLabelText('30 days').props.accessibilityState).toMatchObject({ selected: false })

    fireEvent.press(view.getByLabelText('30 days'))
    expect(onChange).toHaveBeenCalledWith('30-days')
  })
})

describe('Section and EmptyState', () => {
  it('renders a section head as a header at the section scale', async () => {
    const view = await render(
      <Section title="Top categories">
        <></>
      </Section>,
    )
    const head = view.getByRole('header', { name: 'Top categories' })
    expect(StyleSheet.flatten(head.props.style)).toMatchObject({
      fontSize: themeTokens.typography.scale.section.fontSize,
    })
  })

  it('gives an empty state a preview of the real thing', async () => {
    const view = await renderLocalised(
      <EmptyState
        message="Add one to get started."
        testID="empty"
        preview={
          <PreviewCard title="Total balance" accessibilityLabel="Sample">
            <Amount currency="EUR" locale="en" value={3280.5} />
          </PreviewCard>
        }
        title="No accounts yet"
      />,
    )
    expect(StyleSheet.flatten(view.getByTestId('empty').props.style).borderWidth).toBeUndefined()
    expect(StyleSheet.flatten(view.getByLabelText('Sample').props.style).borderWidth).toBe(1)
    expect(view.getByRole('header', { name: 'No accounts yet' })).toBeTruthy()
    expect(view.getByLabelText(/3[.,]280/)).toBeTruthy()
  })
})
