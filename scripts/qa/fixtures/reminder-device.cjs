// Local test build only. Keep the real reminder screens and HTTP requests.
// No native permission request, Expo registration, or remote delivery.
let token
module.exports = {
  isDevice: true,
  hasPushProject: () => true,
  installForegroundNotificationHandler() {},
  PUSH_CHANNEL_ID: 'default',
  expoPushDevice: {
    get platform() {
      return require('react-native').Platform.OS
    },
    getPermission: async () => (token ? 'granted' : 'undetermined'),
    requestPermission: async () => {
      token ??= 'ExpoPushToken[qa-' + require('expo-crypto').randomUUID() + ']'
      return 'granted'
    },
    getToken: async () => token ?? null,
    stopTokenUpdates: async () => {},
  },
}
