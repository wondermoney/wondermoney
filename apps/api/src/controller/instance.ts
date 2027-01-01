import type { Request, Response } from 'express';

import { DI } from '@app/database/di';
import { enabledCryptoChains } from '@config/crypto-explorers';
import { isDemoSignInEnabled } from '@config/demo';
import { instanceName } from '@config/instance-name';
import { isMcpEnabled } from '@config/mcp';
import { statementImportLimits } from '@config/statement-import';
import { aiCapabilities, aiProviderLabel } from '@service/ai/ai-provider';
import { firstAccountIsAdmin } from '@service/auth/instance-admin.service';
import { isSetupRequired } from '@service/auth/instance-setup';
import { signInMethods } from '@service/auth/oidc-provider';
import { passkeyRelyingParty } from '@service/auth/passkey';
import { resolveSignupMode } from '@service/auth/signup-policy';
import { isGoogleSignInConfigured } from '@service/auth/social-sign-in';
import { bankSyncFeatures } from '@service/bank-providers/registry';
import { exampleHouseholdOffer, findExampleHousehold } from '@service/demo-data/example-household.service';
import { canEmailBankKeySetupLink } from '@service/email/bank-key-setup-link-email.service';
import { feedbackInbox, resolveEmailDriver, supportInbox } from '@service/email/email-transport';
import { enableBankingApplicationSetup } from '@service/enable-banking/enable-banking-application-setup';
import { isMarketDataEnabled, marketDataFeatures } from '@service/market-data/registry';
import { isMcpOAuthEnabled } from '@service/mcp/mcp-oauth-config';
import { resolveStorageConfig } from '@service/storage/s3';
import { buildInfo, FRONTEND_URL } from '@utils/constants';
import logger from '@utils/logger';

/**
 * Public description of this server: what it is called, who may sign up, where to ask for help
 * and which optional features it has configured. Clients read it before sign-in, to hide what is not available and,
 * on mobile, to check that a self-hosted server URL is a WonderMoney API at all.
 *
 * `setupRequired` is true while the instance has never had an account (the demo aside): the
 * clients then offer the first-run setup. It turns false at the first account and stays false
 * (services/auth/instance-setup.ts). `firstAccountAdmin` says whether that first account becomes
 * the instance admin: true unless single sign-on's admin groups decide (`OIDC_ADMIN_GROUPS`).
 * Never cached, so a client cannot keep offering setup after it is done.
 *
 * Bump `apiVersion` on a breaking change to the client contract; `MIN_APP_VERSION` lets an
 * operator tell older mobile builds to update. `version` and `commit` say which build the server
 * runs (`dev` and null for a local build).
 */
export async function getInstance(_req: Request, res: Response) {
  const setupRequired = await isSetupRequired();
  res.setHeader('Cache-Control', 'no-store');
  const { commit, version } = buildInfo();
  const bankSync = bankSyncFeatures();
  const signIn = signInMethods();
  const market = marketDataFeatures();
  const statementProvider = aiProviderLabel('statementImport');
  return res.json({
    apiVersion: 1,
    // The web app's address (`APP_URL`), for a link a person opens on another device: the mobile
    // app's "Finish on a computer" in the bank key setup, where the server cannot email the link.
    appUrl: FRONTEND_URL,
    commit,
    features: {
      ai: aiCapabilities(),
      // Emailing a person the link to the bank key setup on the web
      // (`POST /v1/user/enable-banking-credential/setup-link`). Absent on an older server, where the
      // mobile app offers the share sheet instead.
      bankKeySetupEmail: canEmailBankKeySetupLink(),
      bankSync: bankSync.bankSync,
      // `instance` when the operator set an instance-wide Enable Banking credential, `user` when
      // each user adds their own. Whether the caller's household may use the instance one is on
      // the signed-in profile (`GET /v1/user/me/profile`, `bankSyncCredentials`).
      bankSyncCredentials: bankSync.bankSyncCredentials,
      /** The providers this instance enabled through `BANK_PROVIDERS`. */
      bankSyncProviders: bankSync.bankSyncProviders,
      contactForm: supportInbox() !== null,
      // Crypto wallets from public addresses: the chains whose block explorer the operator set
      // (`CRYPTO_BTC_EXPLORER_URL`, `CRYPTO_ETH_EXPLORER_URL`). Empty: off.
      cryptoWalletChains: enabledCryptoChains(),
      // One-click sign-in to the shared read-only demo (`POST /v1/auth/demo`, `DEMO_SIGN_IN_ENABLED`).
      demo: isDemoSignInEnabled(),
      // Example data for people without an account (`/v1/example`): the demo is on and seeded.
      exampleData: await hasExampleHousehold(),
      // False when mail only goes to the log.
      email: resolveEmailDriver() !== 'log',
      // In-app feedback is emailed to SUPPORT_EMAIL, so it needs both an inbox and a real driver.
      feedback: feedbackInbox() !== null,
      fileStorage: resolveStorageConfig() !== null,
      // Assigning money to a goal and moving it out take the `currency` of the amount. An older
      // server refuses a body with it, so the mobile app sends it only where this says so.
      goalAmountCurrency: true,
      // The same two requests take a `note`. An older server refuses a body with it too.
      goalMoneyNotes: true,
      googleSignIn: isGoogleSignInConfigured(),
      marketData: isMarketDataEnabled(),
      /** What the market-data providers here can be asked (`search`, `quote`, `dailyHistory`, `dividends`, `splits`). */
      marketDataCapabilities: market.marketDataCapabilities,
      /** The set-up providers, in the order `MARKET_DATA_PROVIDERS` asks them. */
      marketDataProviders: market.marketDataProviders,
      // The read-only MCP server at `POST /v1/mcp` (`MCP_ENABLED`, on by default).
      mcp: isMcpEnabled(),
      // OAuth for the MCP server, so ChatGPT and other clients can connect with the person's
      // consent instead of a personal token (`MCP_OAUTH_ENABLED`, off by default).
      mcpOAuth: isMcpOAuthEnabled(),
      // Single sign-on through the operator's OIDC provider: "Sign in with <name>". Null when off.
      oidc: signIn.oidc,
      // Passkey sign-in on the web app (better-auth's passkey plugin, always on, OIDC_ONLY too).
      passkey: true,
      // The hostname passkeys belong to (the web app's, from `APP_URL`). The mobile app offers
      // passkeys only when its build lists this hostname among its associated domains.
      passkeyRpId: passkeyRelyingParty(FRONTEND_URL).rpID,
      // False under OIDC_ONLY: the server refuses password sign-in, sign-up and reset.
      passwordSignIn: signIn.passwordSignIn,
      // Mobile push notifications through the Expo push service: always on. Kept for the mobile
      // app, which hides its push switches on an older server that reports false or nothing.
      push: true,
      // PDF statement import: the largest PDF it takes and the provider's family. Null when no
      // model for it is configured. This document is public, so it never names the provider's
      // address; signed-in clients read the provider's name from `GET /v1/user/me/profile`.
      statementImport: statementProvider ? { ...statementImportLimits(), providerKind: statementProvider.kind } : null,
    },
    // The values to enter when registering an Enable Banking application for this server (redirect,
    // privacy and terms URLs, a suggested name and description). Null when Enable Banking is off.
    enableBankingSetup: enableBankingApplicationSetup(),
    firstAccountAdmin: firstAccountIsAdmin(),
    minAppVersion: process.env['MIN_APP_VERSION']?.trim() || null,
    name: instanceName(),
    setupRequired,
    signupMode: resolveSignupMode(),
    // Where users can chip in towards running this instance (`SPONSOR_URL`); null hides the link.
    sponsorUrl: process.env['SPONSOR_URL']?.trim() || null,
    // Shown to users as the place to ask for help; null hides support links.
    supportEmail: supportInbox(),
    version,
  });
}

/** Never the reason this document fails: a demo that cannot be read is not offered. */
const isExampleOffered = exampleHouseholdOffer(() => findExampleHousehold(DI.em));

async function hasExampleHousehold(): Promise<boolean> {
  if (!isDemoSignInEnabled()) return false;
  try {
    return await isExampleOffered();
  } catch (error) {
    logger.error({ error }, 'Could not tell whether there is example data');
    return false;
  }
}
