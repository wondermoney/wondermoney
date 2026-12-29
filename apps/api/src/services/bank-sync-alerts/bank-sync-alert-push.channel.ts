import { BankSyncAlertEventType } from '@entity/BankSyncAlertDelivery';
import { deliverPushNotification, type PushChannelDeps, pushChannelGate } from '@service/push/push-channel';

import type { BankSyncAlertChannelHandler, BankSyncAlertMessage } from './bank-sync-alert-channel';

/**
 * Bank sync alerts as a push notification, for owners who turned the bank-alerts push category on.
 * The text says a connection needs attention, not which bank. An access that ended has no push: the
 * sweep records none, and one asked for all the same is refused.
 */
export function createBankSyncAlertPushChannel(deps: PushChannelDeps): BankSyncAlertChannelHandler {
  return {
    deliver: (message: BankSyncAlertMessage) => (message.event === BankSyncAlertEventType.ACCESS_ENDED
      ? Promise.resolve({ code: 'not_pushed', type: 'failed' })
      : deliverPushNotification(message.recipient.appuserKey, { event: message.event, kind: 'bank_sync_alert' }, deps)),
    gate: (recipient, preference) => pushChannelGate(recipient, preference, 'pushBankSyncAlertsEnabled', 'push_bank_sync_alerts_disabled'),
  };
}
