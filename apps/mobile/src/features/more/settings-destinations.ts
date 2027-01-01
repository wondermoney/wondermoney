export type SettingsSectionId =
  | 'profile'
  | 'security'
  | 'privacy'
  | 'household'
  | 'connections'
  | 'categories'
  | 'tags'
  | 'rules'
  | 'appearance'
  | 'notifications'

export const SETTINGS_HREF = {
  profile: '/settings/profile',
  security: '/settings/security',
  privacy: '/settings/privacy',
  household: '/settings/household',
  connections: '/more/banking',
  categories: '/settings/categories',
  tags: '/settings/tags',
  rules: '/settings/rules',
  appearance: '/settings/preferences',
  notifications: '/settings/notifications',
} as const satisfies Record<SettingsSectionId, string>
