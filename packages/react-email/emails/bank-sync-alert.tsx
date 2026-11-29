import BankSyncAlertEmail, { type BankSyncAlertEmailProps } from "../src/templates/bank-sync-alert";

export * from "../src/templates/bank-sync-alert";

/** A bank connection needs attention; this one is the consent ending in seven days. */
function BankSyncAlertPreview(props: BankSyncAlertEmailProps) {
  return <BankSyncAlertEmail {...props} />;
}

BankSyncAlertPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  kind: "consent_expiring_7d",
  bankName: "Example Bank",
  expiryDate: "16 November",
  reconnectUrl: "https://app.wonder.money/en/settings?tab=connections",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies BankSyncAlertEmailProps;

export default BankSyncAlertPreview;
