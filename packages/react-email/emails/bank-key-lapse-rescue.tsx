import BankKeyLapseRescueEmail, { type BankKeyLapseRescueEmailProps } from "../src/templates/bank-key-lapse-rescue";

export * from "../src/templates/bank-key-lapse-rescue";

/** Sent when a pending Enable Banking key lapses at Day 7 with no data yet, on a server with file storage and a support inbox. */
function BankKeyLapseRescuePreview(props: BankKeyLapseRescueEmailProps) {
  return <BankKeyLapseRescueEmail {...props} />;
}

BankKeyLapseRescuePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  freshKeyUrl: "https://app.wonder.money/en?bankKeyStep=create_application",
  importUrl: "https://app.wonder.money/en?start=import",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies BankKeyLapseRescueEmailProps;

export default BankKeyLapseRescuePreview;
