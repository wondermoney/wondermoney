import QuietEmail, { type QuietEmailProps } from "../src/templates/quiet";

export * from "../src/templates/quiet";

/** To someone who has not used the app for some weeks (`sendQuietEmail`), on a server with a support inbox. */
function QuietPreview(props: QuietEmailProps) {
  return <QuietEmail {...props} />;
}

QuietPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  accounts: 2,
  ctaUrl: "https://app.wonder.money/en/accounts/transactions",
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  transactions: 48,
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies QuietEmailProps;

export default QuietPreview;
