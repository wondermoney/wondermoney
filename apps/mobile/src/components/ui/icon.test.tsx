import { render } from '@testing-library/react-native'
import { Platform } from 'react-native'

import { Icon, type IconProps } from './icon'

describe.each(['android', 'ios'] as const)('Lucide on %s', (platform) => {
  beforeEach(() => { jest.replaceProperty(Platform, 'OS', platform) })
  afterEach(() => { jest.restoreAllMocks() })

  it.each<Pick<IconProps, 'size' | 'weight'> & { strokeWidth: number }>([
    { size: 14, strokeWidth: 2 },
    { size: 16, strokeWidth: 2 },
    { size: 20, strokeWidth: 1.75 },
    { size: 20, strokeWidth: 2, weight: 'semibold' },
  ])('draws a decorative $size pt icon at stroke $strokeWidth', async ({ size, weight, strokeWidth }) => {
    const view = await render(<Icon color="#444444" name="home" size={size} weight={weight} />)
    expect(view.toJSON()).toMatchObject({
      props: {
        className: expect.stringContaining('lucide-house'),
        accessible: false,
        'aria-hidden': true,
        width: size,
        height: size,
        strokeWidth,
      },
    })
  })
})
