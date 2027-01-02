// Copied to the root of the disposable Expo project by owner-build.sh.
const prepareOwner = require('../../scripts/qa/fixtures/owner.cjs')

const signingIn = prepareOwner({
  FileSystem: require('expo-file-system'),
  mode: process.env.EXPO_PUBLIC_APP_ENV,
  origin: process.env.EXPO_PUBLIC_API_BASE_URL,
  platform: require('react-native').Platform.OS,
  readServer: require('./src/lib/server/server-connection').readSavedServerUrl,
  createClient: require('./src/lib/auth/auth-client').createApiAuthClient,
  createAuth: require('./src/lib/auth/app-auth-adapter').createAppAuthAdapter,
  register: require('expo').registerRootComponent,
})
if (!signingIn) require('expo-router/entry')
