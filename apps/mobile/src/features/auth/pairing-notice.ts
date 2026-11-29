import type { TFunction } from 'i18next'

import type { usePairing } from './use-pairing'

export type PairingNotice = { message: string; tone: 'default' | 'destructive' }

/** What to say about a pairing in progress or just failed, on sign-in and on the self-hosting screen. */
export function describePairing(pairing: Pick<ReturnType<typeof usePairing>, 'status' | 'minAppVersion'>, t: TFunction): PairingNotice | undefined {
  switch (pairing.status) {
    case 'pairing':
      return { message: t('auth.pairing.connecting'), tone: 'default' }
    case 'invalid-code':
      return { message: t('auth.pairing.errors.invalidCode'), tone: 'destructive' }
    case 'not-wondermoney':
      return { message: t('auth.server.errors.notWonderMoney'), tone: 'destructive' }
    case 'unreachable':
      return { message: t('auth.server.errors.unreachable'), tone: 'destructive' }
    case 'update-required':
      return {
        message: t('auth.server.errors.updateRequired', { version: pairing.minAppVersion ?? '' }),
        tone: 'destructive',
      }
    case 'unavailable':
      return { message: t('auth.pairing.errors.unavailable'), tone: 'destructive' }
    default:
      return undefined
  }
}
