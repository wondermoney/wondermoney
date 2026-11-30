import ActivationNudgeEmail, { type ActivationNudgeEmailProps } from "../src/templates/activation-nudge";

export * from "../src/templates/activation-nudge";

/** Two days after sign-up, to an account with no financial account yet (`sendActivationNudgeEmail`), on a server with a support inbox. */
function ActivationNudgePreview(props: ActivationNudgeEmailProps) {
  return <ActivationNudgeEmail {...props} />;
}

ActivationNudgePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  ctaUrl: "https://app.wonder.money/en",
  connectUrl: "https://app.wonder.money/en?start=connect",
  importUrl: "https://app.wonder.money/en?start=import",
  manualUrl: "https://app.wonder.money/en?start=manual",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies ActivationNudgeEmailProps;

export default ActivationNudgePreview;
