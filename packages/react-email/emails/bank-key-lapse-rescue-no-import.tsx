import BankKeyLapseRescueEmail, { type BankKeyLapseRescueEmailProps } from "../src/templates/bank-key-lapse-rescue";

export * from "../src/templates/bank-key-lapse-rescue";

/** Sent when a pending Enable Banking key lapses at Day 7 with no data yet, on a server without file storage and without a support inbox. */
function BankKeyLapseRescueNoImportPreview(props: BankKeyLapseRescueEmailProps) {
  return <BankKeyLapseRescueEmail {...props} />;
}

BankKeyLapseRescueNoImportPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  freshKeyUrl: "https://app.wonder.money/en?bankKeyStep=create_application",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies BankKeyLapseRescueEmailProps;

export default BankKeyLapseRescueNoImportPreview;
