import BankKeyWaitingNudgeEmail, { type BankKeyWaitingNudgeEmailProps } from "../src/templates/bank-key-waiting-nudge";

export * from "../src/templates/bank-key-waiting-nudge";

/**
 * Two days after sign-up, to an account with no financial account yet whose Enable Banking key waits
 * for activation (`sendActivationNudgeEmail`), on a server with a support inbox.
 */
function BankKeyWaitingNudgePreview(props: BankKeyWaitingNudgeEmailProps) {
  return <BankKeyWaitingNudgeEmail {...props} />;
}

BankKeyWaitingNudgePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  ctaUrl: "https://app.wonder.money/en?bankKeyStep=activate",
  keyExpiresAt: "2026-12-22T09:30:00.000Z",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies BankKeyWaitingNudgeEmailProps;

export default BankKeyWaitingNudgePreview;
