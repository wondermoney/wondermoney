import LastActivationNudgeEmail, { type LastActivationNudgeEmailProps } from "../src/templates/last-activation-nudge";

export * from "../src/templates/last-activation-nudge";

/** The last reminder to someone whose account has no transactions, on a server with no file storage and no support inbox. */
function LastActivationNudgeNoImportPreview(props: LastActivationNudgeEmailProps) {
  return <LastActivationNudgeEmail {...props} />;
}

LastActivationNudgeNoImportPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  addUrl: "https://app.wonder.money/en/accounts/42?start=add",
  ctaUrl: "https://app.wonder.money/en/accounts/42",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies LastActivationNudgeEmailProps;

export default LastActivationNudgeNoImportPreview;
