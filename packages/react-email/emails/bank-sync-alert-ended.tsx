import BankSyncAlertEmail, { type BankSyncAlertEmailProps } from "../src/templates/bank-sync-alert";

/** The bank's access reached its end date three days ago and nobody reconnected. */
function BankSyncAlertEndedPreview(props: BankSyncAlertEmailProps) {
  return <BankSyncAlertEmail {...props} />;
}

BankSyncAlertEndedPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  kind: "access_ended",
  bankName: "Example Bank",
  expiryDate: "3 November",
  reconnectUrl: "https://app.wonder.money/en/settings?tab=connections",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies BankSyncAlertEmailProps;

export default BankSyncAlertEndedPreview;
