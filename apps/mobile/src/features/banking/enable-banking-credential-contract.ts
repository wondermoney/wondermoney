import { z } from 'zod'

import { readEndpoint, tolerantEnum, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * One PEM certificate block. The app copies and shares this text, so anything else (a private key
 * above all) is refused as a drifted response rather than handed on.
 */
const CERTIFICATE_BLOCK = /^\s*-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/

export const certificatePemSchema = z.string().refine(
  (value) => CERTIFICATE_BLOCK.test(value) && !value.includes('PRIVATE KEY'),
  'certificatePem must be one PEM certificate block',
)

/**
 * The signed-in person's own Enable Banking key. `GET /v1/user/enable-banking-credential` answers
 * null when they have none and never returns key material. `pending` is a key the server
 * generated, waiting for its application ID: when it lapses, and its certificate (public), to copy
 * or share again. Absent on an API older than generated keys; the certificate is absent on an API
 * older than keeping it, and null for a key made before that. One that is not a certificate block
 * reads as none. `banksLinked` counts the banks already linked with the active key (the connect
 * screen's first-or-later guidance); absent from an older API, and a malformed one reads as absent.
 * The pending key's `createdAt` tells a certificate just registered, which Enable Banking may refuse
 * for a few minutes, from an older one; absent from an older API.
 */
const credentialObjectSchema = z.object({
  applicationId: z.string().nullable().optional(),
  banksLinked: z.number().int().nonnegative().optional().catch(undefined),
  pending: z.object({
    certificatePem: certificatePemSchema.nullable().optional().catch(null),
    createdAt: z.string().optional().catch(undefined),
    expiresAt: z.string(),
  }).nullable().optional().catch(undefined),
  status: tolerantEnum(['active', 'invalid', 'pending', 'revoked'], 'unknown'),
})

export const enableBankingCredentialSchema = credentialObjectSchema.nullable()

export type EnableBankingCredential = z.infer<typeof enableBankingCredentialSchema>

export const enableBankingCredentialEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/user/enable-banking-credential',
  schema: enableBankingCredentialSchema,
})

/**
 * `POST /v1/user/enable-banking-credential/certificate`: the server generates a key pair, keeps
 * the private key, and answers the public certificate (PEM) to register in the Control Panel.
 * Calling it again replaces a key still waiting for its application ID, never an active one, and
 * the certificate uploaded for the replaced key no longer activates anything. Needs a fresh
 * session, and the authenticator code when two-factor is on.
 */
export const enableBankingCertificateSchema = z.object({
  certificatePem: certificatePemSchema,
  createdAt: z.string().optional().catch(undefined),
  expiresAt: z.string(),
})

export type EnableBankingCertificate = z.infer<typeof enableBankingCertificateSchema>

export const createEnableBankingCertificateEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/user/enable-banking-credential/certificate',
  schema: enableBankingCertificateSchema,
  successStatuses: [201],
})

/**
 * `POST /v1/user/enable-banking-credential/activate` with `{ applicationId }`, and `automatic: true`
 * on a retry the app sent on its own after a refusal (#1591), which the server records apart: checks the
 * generated key against Enable Banking under that application and makes it the active key. A
 * wrong application answers 400 with its own code (`enable-banking-setup-view-model.ts`). Same
 * session and authenticator rules as the certificate.
 */
export const activateEnableBankingCredentialEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/user/enable-banking-credential/activate',
  // The credential's status, as `GET` answers it: written into the cache straight away.
  schema: credentialObjectSchema,
})

/**
 * `POST /v1/user/enable-banking-credential` with `{ applicationId, privateKeyPem }`: a key Enable
 * Banking made, from the `.pem` file it downloaded. The server checks it against Enable Banking
 * before keeping it, encrypted, as the active key; it is never answered back. A refusal has the
 * activation's codes, and the session and authenticator rules are the same.
 */
export const saveEnableBankingCredentialEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/user/enable-banking-credential',
  schema: credentialObjectSchema,
})

/**
 * `POST /v1/user/enable-banking-credential/setup-link` with `{ step }`: emails the person a link to
 * the web's setup at that step, to the account's own address, which the answer names. Offered only
 * where `GET /v1/instance` says the server can send it (`features.bankKeySetupEmail`). Limited per
 * account (429).
 */
export const emailBankKeySetupLinkEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/user/enable-banking-credential/setup-link',
  schema: z.object({ emailAddress: z.string() }),
})
