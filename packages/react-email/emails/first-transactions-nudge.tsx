import FirstTransactionsNudgeEmail, { type FirstTransactionsNudgeEmailProps } from "../src/templates/first-transactions-nudge";

export * from "../src/templates/first-transactions-nudge";

/**
 * Two days after sign-up, to an account whose household has only accounts added by hand, none of
 * them with a transaction yet (`sendActivationNudgeEmail`), on a server with file storage and a
 * support inbox.
 */
function FirstTransactionsNudgePreview(props: FirstTransactionsNudgeEmailProps) {
  return <FirstTransactionsNudgeEmail {...props} />;
}

FirstTransactionsNudgePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  addUrl: "https://app.wonder.money/en/accounts/42?start=add",
  ctaUrl: "https://app.wonder.money/en/accounts/42",
  importUrl: "https://app.wonder.money/en/accounts/42?start=import",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies FirstTransactionsNudgeEmailProps;

export default FirstTransactionsNudgePreview;
