/**
 * WonderMoney uses a sign-in provider (Google, Apple, OIDC) only to learn who someone is. It
 * never calls the provider afterwards, so it keeps none of the tokens the provider hands back:
 * an access or refresh token would let whoever reads the database act as that person at the
 * provider, and an id_token lists their profile (and, from an OIDC provider, every group they
 * are in). The account row keeps the provider's subject, which is all a later sign-in needs.
 */
export const withoutProviderTokens = <T extends object>(account: T): { data: T } => ({
  data: { ...account, accessToken: null, idToken: null, refreshToken: null },
});

/** better-auth `databaseHooks.account`: every account row is written without provider tokens. */
export const providerTokenFreeAccountHooks = {
  create: { before: <T extends object>(account: T) => Promise.resolve(withoutProviderTokens(account)) },
  update: { before: <T extends object>(account: T) => Promise.resolve(withoutProviderTokens(account)) },
};
