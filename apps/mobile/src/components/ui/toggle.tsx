import { Platform, Switch, type SwitchProps } from 'react-native'

import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * The native switch in the app's colours, and the only place that imports it: violet when on, and
 * when off the outline colour of a field, which shows on every surface. Android draws its thumb in
 * its own green unless told otherwise, and wider than its track, so on dark it takes the light ink:
 * the surface's colour would leave a bite in the track. iOS keeps its white one, whose shadow a
 * colour would remove. React Native also gives that one a top alignment of its own, whatever the row
 * around it asks for, so it is centred here.
 */
export function Toggle({ disabled = false, value, ...rest }: Omit<SwitchProps, 'trackColor' | 'thumbColor' | 'ios_backgroundColor'>) {
  const palette = usePalette()
  const thumb = palette === themeTokens.colors.dark ? palette.foreground : palette.background
  return (
    <Switch
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      disabled={disabled}
      {...rest}
      {...(Platform.OS === 'android' ? { thumbColor: thumb, style: [{ opacity: disabled ? 0.5 : 1 }, rest.style] } : { style: [{ alignSelf: 'center' }, rest.style] })}
      trackColor={{ false: palette.input, true: palette.primary }}
      value={value}
    />
  )
}
