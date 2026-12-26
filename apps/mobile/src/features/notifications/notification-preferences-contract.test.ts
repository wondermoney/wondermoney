import {
  notificationPreferencesEndpoint,
  notificationPreferencesSchema,
  updateNotificationPreferencesEndpoint,
} from './notification-preferences-contract'

const valid = {
  accountRecovery: { effectiveEnabled: true, storedEnabled: true },
  bankSyncAlerts: { effectiveEnabled: true, storedEnabled: true },
  budgetAlerts: { deliverySupported: true, effectiveEnabled: true, storedEnabled: true },
  creditCardDueReminders: { effectiveEnabled: true, storedEnabled: true },
  growth: { effectiveEnabled: false, storedEnabled: false },
  importReminders: { effectiveEnabled: true, storedEnabled: true },
  marketingOptOut: false,
  weeklyInsights: { deliverySupported: false, effectiveEnabled: false, storedEnabled: true },
}

describe('notification preferences contract', () => {
  it('reads and writes the same self-scoped endpoint path', () => {
    expect(notificationPreferencesEndpoint.method).toBe('GET')
    expect(notificationPreferencesEndpoint.path).toBe('/v1/user/me/email-notification-preferences')
    expect(updateNotificationPreferencesEndpoint.method).toBe('PATCH')
    expect(updateNotificationPreferencesEndpoint.path).toBe('/v1/user/me/email-notification-preferences')
  })

  it('accepts the authoritative state shape', () => {
    expect(notificationPreferencesSchema.parse(valid)).toEqual(valid)
  })

  it('requires delivery gating only on the stream categories', () => {
    expect(notificationPreferencesSchema.safeParse({ ...valid, budgetAlerts: { effectiveEnabled: true, storedEnabled: true } }).success).toBe(false)
    // Ungated categories must not carry a delivery flag requirement.
    expect(notificationPreferencesSchema.safeParse({ ...valid, growth: { effectiveEnabled: false, storedEnabled: false } }).success).toBe(true)
  })

  it('strips preference categories and fields the API adds', () => {
    const parsed = notificationPreferencesSchema.parse({ ...valid, productUpdates: { effectiveEnabled: true, storedEnabled: true }, growth: { ...valid.growth, lockedByAdmin: false } })
    expect(parsed).toEqual(valid)
  })

  it('tolerates an older server that does not return bankSyncAlerts yet', () => {
    const { bankSyncAlerts: _omitted, ...older } = valid
    const parsed = notificationPreferencesSchema.parse(older)
    expect(parsed.bankSyncAlerts).toBeUndefined()
  })

  it('accepts a response from before the import reminders existed', () => {
    const { importReminders: _omitted, ...older } = valid
    expect(notificationPreferencesSchema.parse(older)).toEqual(older)
  })

  it('accepts a response from before card reminders existed and validates the new state', () => {
    const { creditCardDueReminders: _omitted, ...older } = valid
    expect(notificationPreferencesSchema.parse(older).creditCardDueReminders).toBeUndefined()
    expect(notificationPreferencesSchema.safeParse({ ...valid, creditCardDueReminders: { storedEnabled: 'yes' } }).success).toBe(false)
  })

  it('rejects a malformed bankSyncAlerts category', () => {
    expect(notificationPreferencesSchema.safeParse({ ...valid, bankSyncAlerts: { storedEnabled: 'yes' } }).success).toBe(false)
  })

  it('rejects a non-boolean marketing opt-out', () => {
    expect(notificationPreferencesSchema.safeParse({ ...valid, marketingOptOut: 'no' }).success).toBe(false)
  })
})
