import { Tabs } from 'expo-router'
import { useTranslation } from 'react-i18next'

import { PRIMARY_DESTINATIONS } from '@/components/shell/navigation'
import { usePalette } from '@/theme/use-palette'

/** Parent layout owns the controls. Keep the tab navigator for state and history. */
export default function ProductTabsLayout() {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <Tabs
      backBehavior="history"
      tabBar={() => null}
      screenOptions={{ animation: 'none', headerShown: false, sceneStyle: { backgroundColor: palette.background } }}
    >
      {PRIMARY_DESTINATIONS.map(({ id }) => (
        <Tabs.Screen key={id} name={id === 'home' ? 'index' : id} options={{ title: t(`navigation.${id}`) }} />
      ))}
    </Tabs>
  )
}
