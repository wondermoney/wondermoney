import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application'
import Constants, { ExecutionEnvironment } from 'expo-constants'
import { isEmbeddedLaunch, isEnabled, updateId } from 'expo-updates'

import { isAppEnvironment } from '@/lib/env/env'

import type { AppDisplayInfo } from './link-policy'
import type { AppVersion } from './version-info'

type DisplayInput = Readonly<{
  version: unknown
  environment: unknown
}>

const approvedVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export function getAppDisplayInfo(input: DisplayInput): AppDisplayInfo | null {
  if (typeof input.version !== 'string' || !approvedVersion.test(input.version)) return null
  if (!isAppEnvironment(input.environment)) return null
  return { version: input.version, environment: input.environment }
}

export function getRuntimeAppVersion(): AppVersion | null {
  const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient
  const version = (isExpoGo ? null : nativeApplicationVersion) ?? Constants.expoConfig?.version
  if (!version || !approvedVersion.test(version)) return null
  return {
    version,
    buildNumber: isExpoGo ? null : nativeBuildVersion,
    updateId: isEnabled && !isEmbeddedLaunch ? updateId : null,
  }
}

export function getRuntimeAppDisplayInfo(appVersion = getRuntimeAppVersion()): AppDisplayInfo | null {
  return getAppDisplayInfo({
    version: appVersion?.version,
    environment: process.env.EXPO_PUBLIC_APP_ENV,
  })
}
