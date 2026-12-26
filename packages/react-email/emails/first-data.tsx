import FirstDataEmail, { type FirstDataEmailProps } from "../src/templates/first-data";

export * from "../src/templates/first-data";

/** After a first bank sync that brought two accounts' transactions (`sendFirstDataEmail`), on a server with a support inbox. */
function FirstDataPreview(props: FirstDataEmailProps) {
  return <FirstDataEmail {...props} />;
}

FirstDataPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  arrivedIn: "accounts",
  ctaUrl: "https://app.wonder.money/en/accounts/transactions",
  places: 2,
  replyEnabled: true,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  since: "2026-01-08T00:00:00.000Z",
  transactions: 312,
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies FirstDataEmailProps;

export default FirstDataPreview;
