// Opt in from a disposable copy of metro.config.js only. The regular mobile
// project never imports this resolver or the simulated notification device.
module.exports = function reminderMetro(config, env = process.env) {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(env.EXPO_PUBLIC_API_BASE_URL)?.[1]
  if (
    env.WM_QA_MOCK_NOTIFICATION_DEVICE !== '1' ||
    env.EXPO_PUBLIC_APP_ENV !== 'local' ||
    env.EAS_BUILD ||
    !port ||
    Number(port) < 1024 ||
    Number(port) > 65535
  )
    throw Error('Reminder simulation requires an explicit local loopback test build')

  const resolve = config.resolver.resolveRequest
  config.resolver.resolveRequest = (context, name, platform) => {
    const native = platform === 'android' || platform === 'ios'
    const reminder = context.originModulePath.endsWith('/features/notifications/weekly-reminder.tsx')
    if (native && (name === '@/lib/push/push-device' || (reminder && name === 'expo-device')))
      return { type: 'sourceFile', filePath: require.resolve('./reminder-device.cjs') }
    return (resolve ?? context.resolveRequest)(context, name, platform)
  }
}
