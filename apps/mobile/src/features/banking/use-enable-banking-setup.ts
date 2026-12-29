import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import {
  activateEnableBankingCredentialEndpoint,
  createEnableBankingCertificateEndpoint,
  emailBankKeySetupLinkEndpoint,
  type EnableBankingCertificate,
  enableBankingCredentialEndpoint,
  saveEnableBankingCredentialEndpoint,
} from './enable-banking-credential-contract'
import type { EnableBankingSetupScreenStepId } from './enable-banking-setup-view-model'
import { enableBankingCredentialKey } from './query-keys'

/** The signed-in person's own Enable Banking key (`GET /v1/user/enable-banking-credential`), per session epoch. */
export function useEnableBankingCredential() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useEnableBankingCredential requires an authenticated runtime')
  return useQuery({
    queryKey: enableBankingCredentialKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(enableBankingCredentialEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

/** A sensitive step's input: the authenticator code, when two-factor is on. */
export type SensitiveStepInput = Readonly<{ totpCode?: string }>

/** Re-reads the credential, so the setup and the connect screen see what the server now holds. */
export function useInvalidateEnableBankingCredential() {
  const { runtime } = useProductRuntime()
  const queryClient = useQueryClient()
  return () => runtime
    ? queryClient.invalidateQueries({ queryKey: enableBankingCredentialKey(runtime.epochId), exact: true })
    : Promise.resolve()
}

/**
 * Asks the server to generate a key pair and answers its certificate. The private key stays on
 * the server; the certificate is public, and the server hands it out again with the waiting key
 * (`pending.certificatePem`), so the setup can show it on coming back.
 */
export function useCreateEnableBankingCertificate() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCreateEnableBankingCertificate requires an authenticated runtime')
  const invalidate = useInvalidateEnableBankingCredential()
  return useMutation({
    retry: false,
    networkMode: 'always',
    scope: { id: 'enable-banking-credential' },
    mutationFn: ({ totpCode }: SensitiveStepInput): Promise<EnableBankingCertificate> => (
      runtime.apiClient.write(createEnableBankingCertificateEndpoint, { commit: () => undefined, totpCode })
    ),
    onSuccess: () => invalidate(),
  })
}

/** What activating sends: `automatic` marks a retry the app sent on its own after a refusal. */
export type ActivateEnableBankingCredentialInput = SensitiveStepInput & { applicationId: string; automatic?: boolean }

/**
 * Activates the generated key under the application ID Enable Banking gave its certificate. On
 * success the answer goes into the cache before the re-read, so the credential reads active (and
 * the connect screen moves on to the bank list) even if the re-read fails.
 */
export function useActivateEnableBankingCredential() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useActivateEnableBankingCredential requires an authenticated runtime')
  const queryClient = useQueryClient()
  const invalidate = useInvalidateEnableBankingCredential()
  return useMutation({
    retry: false,
    networkMode: 'always',
    scope: { id: 'enable-banking-credential' },
    mutationFn: ({ applicationId, automatic, totpCode }: ActivateEnableBankingCredentialInput) => (
      runtime.apiClient.write(activateEnableBankingCredentialEndpoint, {
        body: { applicationId, ...(automatic ? { automatic: true } : {}) },
        commit: () => undefined,
        totpCode,
      })
    ),
    onSuccess: (credential) => {
      queryClient.setQueryData(enableBankingCredentialKey(runtime.epochId), credential)
      // Not waited for: the active key takes the setup off the screen, and a caller that is gone
      // by the time the re-read ends is never told that it worked.
      void invalidate()
    },
  })
}

/**
 * Saves a key Enable Banking made (its `.pem` file) as the active one, cached as an activation is.
 * The key is this mutation's input, so the caller resets it once it settles, and nothing is kept
 * after the setup closes.
 */
export function useSaveEnableBankingCredential() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useSaveEnableBankingCredential requires an authenticated runtime')
  const queryClient = useQueryClient()
  const invalidate = useInvalidateEnableBankingCredential()
  return useMutation({
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    scope: { id: 'enable-banking-credential' },
    mutationFn: ({ applicationId, privateKeyPem, totpCode }: SensitiveStepInput & { applicationId: string; privateKeyPem: string }) => (
      runtime.apiClient.write(saveEnableBankingCredentialEndpoint, { body: { applicationId, privateKeyPem }, commit: () => undefined, totpCode })
    ),
    onSuccess: (credential) => {
      queryClient.setQueryData(enableBankingCredentialKey(runtime.epochId), credential)
      // Not waited for: the active key takes the setup off the screen, and a caller that is gone
      // by the time the re-read ends is never told that it worked.
      void invalidate()
    },
  })
}

/**
 * Asks the server to email the person the web's link to `step`, and answers the address it went to.
 * Sent once: no retry, so one tap is never two emails.
 */
export function useEmailBankKeySetupLink() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useEmailBankKeySetupLink requires an authenticated runtime')
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ step }: { step: EnableBankingSetupScreenStepId }) => (
      runtime.apiClient.write(emailBankKeySetupLinkEndpoint, { body: { step }, commit: () => undefined })
    ),
  })
}
