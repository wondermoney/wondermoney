import { deliverPushNotification, type PushChannelDeps, pushChannelGate } from '@service/push/push-channel';

import type { CreditCardDueReminderChannelHandler, CreditCardDueReminderMessage } from './credit-card-due-reminder.service';

/**
 * Payment-due reminders as a push notification, for owners who turned the card-reminders push
 * category on. The text says when the payment is due, never how much or on which card.
 */
export function createCreditCardDueReminderPushChannel(deps: PushChannelDeps): CreditCardDueReminderChannelHandler {
  return {
    available: () => true,
    deliver: (message: CreditCardDueReminderMessage) => deliverPushNotification(
      message.recipient.appuserKey,
      { accountKey: message.accountKey, daysUntilDue: Math.max(0, message.daysUntilDue), kind: 'credit_card_due' },
      deps,
    ),
    gate: (recipient, preference) => pushChannelGate(recipient, preference, 'pushCreditCardDueRemindersEnabled', 'push_credit_card_due_reminders_disabled'),
  };
}
