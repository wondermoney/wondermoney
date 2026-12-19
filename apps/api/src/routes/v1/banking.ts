import express from 'express';

import { getBankList, getBankSyncStatus, startBankConnection, unlinkRequisition } from '@controller/banking';
import { getBankingAlerts } from '@controller/banking-alerts';
import { getBankConnections, getBankConnectionSyncs } from '@controller/banking-connections';
import { answerReconnectCardQuestionHandler, decideExistingAccountOfferHandler, getExistingAccountOffers, getReconnectCardQuestions } from '@controller/banking-existing-accounts';
import { finishLegacyBankMigration, readLegacyBankMigration, readLegacyBankMigrationOverview } from '@controller/banking-legacy-migration';
import { connectSimplefinBank, disconnectSimplefinBank, getSimplefinConnectionSyncs } from '@controller/banking-simplefin';
import { blockDemoStateChange } from '@middleware/demo';
import { bankConnectRateLimit } from '@middleware/rate-limit';

const router = express.Router();

router.get('/bank', getBankList);
router.get('/alerts', getBankingAlerts);
router.get('/connections', getBankConnections);
router.get('/connections/:connectionId/syncs', getBankConnectionSyncs);
router.get('/legacy-migration', readLegacyBankMigrationOverview);
router.get('/legacy-migration/:connectionId', readLegacyBankMigration);
router.post('/legacy-migration/:connectionId', blockDemoStateChange, finishLegacyBankMigration);
router.get('/sync/:incidentId/status', getBankSyncStatus);
// Accounts a link found already in the household as another member's, and the person's choice for each.
router.get('/existing-account-offers', getExistingAccountOffers);
router.post('/existing-account-offers/:offerId', blockDemoStateChange, decideExistingAccountOfferHandler);
// Cards a Reconnect could not match to the renewed connection's look-alikes, and the person's answer for each.
router.get('/reconnect-card-questions', getReconnectCardQuestions);
router.post('/reconnect-card-questions/:questionId', blockDemoStateChange, answerReconnectCardQuestionHandler);
router.post('/simplefin/connections', blockDemoStateChange, bankConnectRateLimit(), connectSimplefinBank);
router.get('/simplefin/connections/:connectionId/syncs', getSimplefinConnectionSyncs);
router.delete('/simplefin/connections/:connectionId', disconnectSimplefinBank);
// Starting a link creates a connection, and at consent the household's accounts: a write, so a
// POST, which `blockViewerWrite` and the Origin check cover like every other write.
router.post('/bank/:bankId/start', blockDemoStateChange, startBankConnection);
// Deprecated: mobile builds already in the stores start a link with a GET. Same controller, so its
// role check refuses a viewer here too (`blockViewerWrite` lets every GET through). Listed in
// `STATE_CHANGING_GETS` (household-viewer-policy.test.ts). Remove it once the minimum supported
// mobile version sends POST.
router.get('/bank/:bankId/start', blockDemoStateChange, startBankConnection);
router.delete('/requisition/:requisitionId', unlinkRequisition);

export default router;
