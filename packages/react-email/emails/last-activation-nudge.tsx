import LastActivationNudgeEmail, { type LastActivationNudgeEmailProps } from "../src/templates/last-activation-nudge";

export * from "../src/templates/last-activation-nudge";

/** The last reminder (`sendLastActivationNudgeEmail`) to someone with no account yet, on a server with file storage and a support inbox. */
function LastActivationNudgePreview(props: LastActivationNudgeEmailProps) {
  return <LastActivationNudgeEmail {...props} />;
}

LastActivationNudgePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  connectUrl: "https://app.wonder.money/en?start=connect",
  ctaUrl: "https://app.wonder.money/en?start=import",
  importUrl: "https://app.wonder.money/en?start=import",
  manualUrl: "https://app.wonder.money/en?start=manual",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies LastActivationNudgeEmailProps;

export default LastActivationNudgePreview;
