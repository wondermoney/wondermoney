export type SettingsSectionId =
  | 'profile'
  | 'security'
  | 'privacy'
  | 'household'
  | 'connections'
  | 'categories'
  | 'rules'
  | 'appearance'
  | 'notifications'

export const SETTINGS_HREF: Record<SettingsSectionId, string> = {
  profile: '/settings/profile',
  security: '/settings/security',
  privacy: '/settings/privacy',
  household: '/settings/household',
  connections: '/more/banking',
  categories: '/settings/categories',
  rules: '/settings/rules',
  appearance: '/settings/preferences',
  notifications: '/settings/notifications',
}
