export const mfaFactorsKey = (epochId: number) => ['security', 'mfa-factors', epochId] as const
export const hasPasswordKey = (epochId: number) => ['security', 'has-password', epochId] as const
export const dataExportsKey = (epochId: number) => ['security', 'data-exports', epochId] as const
export const passkeysKey = (epochId: number) => ['security', 'passkeys', epochId] as const
