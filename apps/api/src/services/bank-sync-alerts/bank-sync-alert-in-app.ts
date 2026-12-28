import { createHash } from 'node:crypto';

import { BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import type { ConnectionHealthRow } from '@service/bank-sync-alerts/bank-sync-alert-health.repository';
import { type BankSyncAlertAction, bankSyncAlertAction, type BankSyncAlertEvent, type BankSyncAlertReason, bankSyncAlertReason, decideBankSyncAlert } from '@service/bank-sync-alerts/bank-sync-alert-policy';
import { daysUntil } from '@service/enable-banking/enable-banking-consent';
import { encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';

/** The in-app banner's view of a bank sync alert (`GET /v1/banking/alerts`). */
export interface InAppBankSyncAlertDto {
  /**
   * What fixes it: `reconnect` the bank, or `fix-provider-application` when the latest failure is
   * Enable Banking refusing the household's application (`provider_application_inactive`): the
   * client then points to the bank provider settings first, with a reconnect beside it.
   */
  action: BankSyncAlertAction;
  /** The id `POST /v1/banking/bank/:bankId/start` takes to connect this bank again. */
  bankId: null | string;
  /** Whole days until the consent ends (`consent_expiring`). */
  daysUntilExpiry: null | number;
  /** When the consent ends (`consent_expiring`), or ended (`access_ended`). */
  expiresAt: null | string;
  /** The first failed sync of the streak (`sync_failing`). */
  failingSince: null | string;
  /** Opaque and stable for one alert episode and stage: clients key dismissals on it. */
  id: string;
  institutionName: null | string;
  /** The mobile app drops an alert whose kind it does not know, so a new one shows nothing on an older app. */
  kind: 'access_ended' | 'consent_expiring' | 'consent_revoked' | 'sync_failing';
  /** Why a failing sync needs different guidance. */
  reason?: BankSyncAlertReason;
}

const KIND: Record<BankSyncAlertEvent, InAppBankSyncAlertDto['kind']> = {
  [BankSyncAlertEventType.ACCESS_ENDED]: 'access_ended',
  [BankSyncAlertEventType.CONSENT_EXPIRING_1D]: 'consent_expiring',
  [BankSyncAlertEventType.CONSENT_EXPIRING_7D]: 'consent_expiring',
  [BankSyncAlertEventType.CONSENT_REVOKED]: 'consent_revoked',
  [BankSyncAlertEventType.SYNC_FAILING]: 'sync_failing',
};

/** The same decisions the emails are sent from, as banner rows. */
export function toInAppBankSyncAlerts(connections: readonly ConnectionHealthRow[], now: Date): InAppBankSyncAlertDto[] {
  const alerts: InAppBankSyncAlertDto[] = [];
  for (const connection of connections) {
    const decision = decideBankSyncAlert(connection, now);
    if (!decision) continue;
    const kind = KIND[decision.event];
    const latestErrorCode = kind === 'sync_failing' ? connection.failureStreak?.latestErrorCode : undefined;
    const name = connection.aspspName.trim();
    alerts.push({
      action: bankSyncAlertAction(latestErrorCode),
      bankId: connection.aspspCountry && name ? encodeEnableBankingInstitutionId({ country: connection.aspspCountry, name }) : null,
      daysUntilExpiry: kind === 'consent_expiring' ? daysUntil(connection.accessValidUntil, now) : null,
      expiresAt: kind === 'consent_expiring' || kind === 'access_ended' ? (connection.accessValidUntil?.toISOString() ?? null) : null,
      failingSince: kind === 'sync_failing' ? (connection.failureStreak?.since.toISOString() ?? null) : null,
      id: createHash('sha256').update(`${connection.enableBankingConnectionKey}:${decision.event}:${decision.episodeKey}`).digest('hex').slice(0, 16),
      institutionName: name || null,
      kind,
      reason: bankSyncAlertReason(latestErrorCode),
    });
  }
  return alerts;
}
