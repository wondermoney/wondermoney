import express from 'express';

import { createApiTokenController, listApiTokens, revokeApiToken } from '@controller/api-token';
import { getCalendarFeedToken, resetCalendarFeedToken, revokeCalendarFeedToken } from '@controller/calendar';
import { downloadDataExport, getDataExport, listDataExports, startDataExport } from '@controller/data-export';
import { commitDataRestore, getDataRestore, listDataRestores, startDataRestore, validateDataRestore } from '@controller/data-restore';
import { getEmailNotificationPreferences, patchEmailNotificationPreferences } from '@controller/email-notifications';
import {
  activateEnableBankingCredential,
  createEnableBankingCertificate,
  deleteEnableBankingCredential,
  emailBankKeySetupLink,
  getEnableBankingCredential,
  saveEnableBankingCredential,
} from '@controller/enable-banking-credential';
import { getHomeProgress,getWeeklyReminder,getWeeklyReview, getWeeklyReviews, putWeeklyReminder, updateHomeProgress, updateWeeklyReview } from '@controller/home-progress';
import { getMcpDiscovery, listMcpCalls, listMcpOAuthClients, revokeMcpOAuthClient } from '@controller/mcp';
import { createPairingCodeController, getMobileCompanion, listDevices, revokeDevice } from '@controller/mobile-pairing';
import { completeOnboarding, getOnboardingBootstrap } from '@controller/onboarding';
import { getPushPreferences, patchPushPreferences, registerPushDevice, sendTestPush, unregisterPushDevice } from '@controller/push';
import { getServiceAnalytics, putServiceAnalytics } from '@controller/service-analytics';
import { getUnfinishedImport } from '@controller/transaction-import';
import {
  completeOnboardingStep,
  deleteCurrentUserAccount,
  getCurrentUserProfile,
  getOnboarding,
  getRequisition,
  getRequisitions,
  getUserAccountInformation,
  updateData,
} from '@controller/user';
import { getPreferences, patchPreferences } from '@controller/user-preferences';
import { requirePreviewFeatures } from '@middleware/preview-features';
import { bankConnectRateLimit, dataExportRateLimit, dataRestoreRateLimit, enableBankingActivateRateLimit, enableBankingCertificateRateLimit, enableBankingSetupLinkRateLimit, pushTestRateLimit } from '@middleware/rate-limit';
import { requireSensitiveSession } from '@middleware/sensitive-session';

const router = express.Router();

// Irreversible: removes the better-auth identity and, for a household owner, dissolves the
// household. Needs a fresh session and TOTP when two-factor authentication is enabled.
router.delete('/me', requireSensitiveSession, deleteCurrentUserAccount);
router.get('/me/profile', getCurrentUserProfile);
router.get('/me/home-progress', requirePreviewFeatures, getHomeProgress);
router.post('/me/home-progress/actions', requirePreviewFeatures, updateHomeProgress);
router.get('/me/weekly-reminder',requirePreviewFeatures,getWeeklyReminder);
router.put('/me/weekly-reminder',requirePreviewFeatures,putWeeklyReminder);
router.get('/me/weekly-reviews', requirePreviewFeatures, getWeeklyReviews);
router.get('/me/weekly-reviews/:ref', requirePreviewFeatures, getWeeklyReview);
router.post('/me/weekly-reviews/:ref/actions', requirePreviewFeatures, updateWeeklyReview);
router.get('/me/unfinished-import', getUnfinishedImport);
// Personal API tokens. Registered before `/:userId` (single path segment, would otherwise
// shadow it). Tokens themselves can never reach this mount: the API-token scope allowlist
// excludes `/v1/user`, and `requireSensitiveSession` rejects a token bearer explicitly.
router.get('/api-tokens', listApiTokens);
router.post('/api-tokens', requireSensitiveSession, createApiTokenController);
router.delete('/api-tokens/:id', revokeApiToken);
// Recent calls made by an MCP client with one of the member's tokens. Read-only, and like the
// rest of `/v1/user` it is never reachable with a token.
router.get('/mcp-calls', listMcpCalls);
// The OAuth clients (ChatGPT and the like) the member let into the MCP server, and revoking one.
// The member's own grants only; like the rest of `/v1/user`, never reachable with a token.
router.get('/me/mcp-discovery', getMcpDiscovery);
router.get('/mcp-clients', listMcpOAuthClients);
router.delete('/mcp-clients/:clientId', revokeMcpOAuthClient);
// The calendar feed's own credential. Same mount and the same sensitive-session gate for the
// reset, which both mints and revokes; the feed itself lives at `/v1/calendar/bills.ics`.
router.get('/calendar-feed-token', getCalendarFeedToken);
router.post('/calendar-feed-token', requireSensitiveSession, resetCalendarFeedToken);
router.delete('/calendar-feed-token', revokeCalendarFeedToken);
// QR pairing with the mobile app. Minting a code hands out a session, so it needs a fresh
// session and TOTP when the account has it — the phone then skips the second factor.
router.post('/pairing-codes', requireSensitiveSession, createPairingCodeController);
router.get('/devices', listDevices);
router.get('/me/mobile-companion', getMobileCompanion);
router.delete('/devices/:sessionId', revokeDevice);
router.get('/me/email-notification-preferences', getEmailNotificationPreferences);
router.patch('/me/email-notification-preferences', patchEmailNotificationPreferences);
// Mobile push (`services/push`). The device routes need a signed-in session, which the device ends
// with; the demo account cannot register one (`blockDemoMutation` on this mount).
router.get('/me/push-preferences', getPushPreferences);
router.patch('/me/push-preferences', patchPushPreferences);
router.post('/me/push-devices', registerPushDevice);
router.delete('/me/push-devices/:token', unregisterPushDevice);
router.post('/me/push-test', pushTestRateLimit(), sendTestPush);
router.get('/me/preferences', getPreferences);
router.get('/me/service-analytics', getServiceAnalytics);
router.put('/me/service-analytics', putServiceAnalytics);
router.patch('/me/preferences', patchPreferences);
router.get('/me/onboarding', getOnboardingBootstrap);
router.get('/me/exports', listDataExports);
router.post('/me/exports', dataExportRateLimit(), startDataExport);
router.get('/me/exports/:exportId', getDataExport);
router.get('/me/exports/:exportId/download', dataExportRateLimit(), downloadDataExport);
router.get('/me/restores', listDataRestores);
router.post('/me/restores', dataRestoreRateLimit(), startDataRestore);
router.get('/me/restores/:restoreId', getDataRestore);
router.post('/me/restores/:restoreId/validate', dataRestoreRateLimit(), validateDataRestore);
router.post('/me/restores/:restoreId/commit', dataRestoreRateLimit(), commitDataRestore);
router.post('/me/onboarding/complete', completeOnboarding);
// Registered before `/:userId` (single path segment, would otherwise shadow it) —
// same reasoning as `/me/profile` above.
// Pasting or removing a key decides which application reads the person's banks, so like API
// tokens it needs a fresh session and TOTP when the account has it, and a per-person limit.
router.post('/enable-banking-credential', requireSensitiveSession, bankConnectRateLimit(), saveEnableBankingCredential);
router.get('/enable-banking-credential', getEnableBankingCredential);
router.delete('/enable-banking-credential', requireSensitiveSession, bankConnectRateLimit(), deleteEnableBankingCredential);
// Let WonderMoney generate the key: the certificate creates a pending key pair (the private key
// never leaves the server), and activate checks it against Enable Banking under the application ID
// the person registered it as. Both hand out bank access, so they are gated the same way; activate's
// limit leaves room for the apps' automatic retries of a refusal (#1591).
router.post('/enable-banking-credential/certificate', requireSensitiveSession, enableBankingCertificateRateLimit(), createEnableBankingCertificate);
router.post('/enable-banking-credential/activate', requireSensitiveSession, enableBankingActivateRateLimit(), activateEnableBankingCredential);
// Emails the setup's web link to the account's own address. It hands out no access (the link carries
// no token), so it needs no fresh session; the per-account limit is what bounds it.
router.post('/enable-banking-credential/setup-link', enableBankingSetupLinkRateLimit(), emailBankKeySetupLink);
router.get('/:userId', getUserAccountInformation);
router.patch('/:userId', updateData);
router.get('/:userId/requisitions', getRequisitions);
router.get('/:userId/requisition/:requisitionId', getRequisition);
router.get('/:userId/onboarding', getOnboarding);
router.post('/:userId/onboarding/:step/complete', completeOnboardingStep);

export default router;
