import { z } from 'zod'

import type { ApiClient } from '@/lib/api/client'
import { ApiError, isValidationRefusal } from '@/lib/api/errors'
import { writeEndpoint } from '@/lib/api/runtime-schema'

import type { InstallSource } from '@/lib/telemetry/install-source'

import type { SignupLocale } from './resolve-signup-locale'

const authCallbackResultSchema = z
  .object({ appuserKey: z.union([z.string(), z.number()]).optional(), outcome: z.string().optional() })
  .passthrough()

export type AuthCallbackResult = z.infer<typeof authCallbackResultSchema>

export const authCallbackEndpoint = writeEndpoint<AuthCallbackResult>({
  method: 'POST',
  path: '/v1/auth/callback',
  schema: authCallbackResultSchema,
  successStatuses: [200, 201],
})

/**
 * A failure that says nothing about the account or the session: the server could not be
 * reached, was down, or asked the app to back off. The caller must keep the session.
 */
const isTransient = (error: unknown): boolean => (
  error instanceof ApiError
  && (error.code === 'network'
    || (error.code === 'http' && error.status !== undefined && (error.status >= 500 || error.status === 429)))
)

/**
 * `failed`: the server refused to provision this user (the session should not be used).
 * `unavailable`: a transient failure; the stored session is still valid and must survive it.
 */
export type ProvisionOutcome = 'provisioned' | 'failed' | 'unavailable' | { joinScope: string }

/**
 * Where the install came from, for a sign-in that may create an account. `isWanted` is false once
 * the person gave up on this account check or a newer one took over: it must then ask Play nothing
 * and create nothing. `claim` is `isWanted` for the request that creates the account, asked as that
 * request goes out.
 */
export type SignupInstallSource = Pick<InstallSource, 'close' | 'read'> & Readonly<{
  claim: () => boolean
  isWanted: () => boolean
}>

/**
 * With `install`, the API is asked first whether this creates an account, and only then is Google
 * Play asked which website page the install came from: someone who has an account may have usage
 * analytics turned off on it, which this device can't know yet.
 */
export async function provisionAppUser(
  apiClient: ApiClient,
  locale: SignupLocale,
  inviteToken?: string,
  fromDemo?: boolean,
  install?: SignupInstallSource,
): Promise<ProvisionOutcome> {
  // Not sent, so nothing is known about the account, and the session may be someone else's by now.
  let withheld = false
  const sendIf = (allowed: boolean) => {
    withheld = !allowed
    return allowed
  }
  try {
    const signup = { ...(fromDemo ? { fromDemo: true } : {}), ...(inviteToken ? { inviteToken } : {}), locale }
    if (!install) return outcomeOf(await postCallback(apiClient, signup), inviteToken)
    let askedWith: string | undefined
    let result = await postCallback(apiClient, { ...signup, askBeforeCreating: true }, (accessToken) => {
      askedWith = accessToken
      return sendIf(install.isWanted())
    })
    if (result?.outcome === 'new') {
      if (!install.isWanted()) return 'unavailable'
      const landingSource = await install.read()
      // The API said "new" about the session it was asked with. Never create another one's account.
      result = await postCallback(
        apiClient,
        { ...signup, ...(landingSource ? { landingSource } : {}) },
        (accessToken) => sendIf(accessToken === askedWith && install.claim()),
      )
      install.close()
    }
    return outcomeOf(result, inviteToken)
  } catch (error) {
    if (withheld) return 'unavailable'
    if (NEWER_LOCALES.has(locale) && isValidationRefusal(error)) return provisionAppUser(apiClient, 'en', inviteToken, fromDemo, install)
    return isTransient(error) ? 'unavailable' : 'failed'
  }
}

/*
 * The locales a server still in use may not know: self-hosted ones are updated months later, and
 * none says which languages it has. It rejects them in the request's locale enum: a plain
 * validation 400 (`bad_request`) before the callback runs, which would sign the person out on
 * every launch. The app then asks once more in English: an existing account keeps its language,
 * and a new one starts in English, the language that server's web app would have given it. The
 * app itself stays in the person's language. Every other refusal stands, a 400 with its own code
 * above all: the unverified reconnect (`account_reconnect_email_unverified`) has already sent an
 * email, and asking again would send a second one.
 */
const NEWER_LOCALES: ReadonlySet<SignupLocale> = new Set(['it', 'fr', 'de'])

/** Sign-in can succeed with an unused invite. Only a committed join returns a scope. */
function outcomeOf(result: AuthCallbackResult, inviteToken?: string): ProvisionOutcome {
  if (inviteToken && typeof result?.joinScope === 'string' && /^[a-f0-9]{64}$/.test(result.joinScope)) {
    return { joinScope: result.joinScope }
  }
  return 'provisioned'
}

function postCallback(apiClient: ApiClient, body: Record<string, unknown>, canSend?: (accessToken: string) => boolean) {
  return apiClient.write(authCallbackEndpoint, { body, commit: () => undefined, ...(canSend ? { canSend } : {}) })
}
