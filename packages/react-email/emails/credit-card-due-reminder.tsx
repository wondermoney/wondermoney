import CreditCardDueReminderEmail, { type CreditCardDueReminderEmailProps } from "../src/templates/credit-card-due-reminder";

export * from "../src/templates/credit-card-due-reminder";

/** A card statement is due in a few days and still has a balance. */
function CreditCardDueReminderPreview(props: CreditCardDueReminderEmailProps) {
  return <CreditCardDueReminderEmail {...props} />;
}

CreditCardDueReminderPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  accountName: "Gold Card",
  amountDue: "€428.30",
  periodLabel: "1 October – 31 October",
  dueDate: "25 November",
  daysUntilDue: 3,
  statementUrl: "https://app.wonder.money/en/accounts/12?tab=statements",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies CreditCardDueReminderEmailProps;

export default CreditCardDueReminderPreview;
