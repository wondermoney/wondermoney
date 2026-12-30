import BankKeyWaitingNudgeEmail, { type BankKeyWaitingNudgeEmailProps } from "../src/templates/bank-key-waiting-nudge";

export * from "../src/templates/bank-key-waiting-nudge";

/**
 * About an hour after sign-up, to an account with no financial account yet whose Enable Banking key waits
 * for activation (`sendActivationNudgeEmail`), on a server with a support inbox and
 * file storage.
 */
function BankKeyWaitingNudgePreview(props: BankKeyWaitingNudgeEmailProps) {
  return <BankKeyWaitingNudgeEmail {...props} />;
}

BankKeyWaitingNudgePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  ctaUrl: "https://app.wonder.money/en?bankKeyStep=resume",
  importUrl: "https://app.wonder.money/en?start=import",
  keyExpiresAt: "2026-12-22T09:30:00.000Z",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies BankKeyWaitingNudgeEmailProps;

export default BankKeyWaitingNudgePreview;
