import FirstDataEmail, { type FirstDataEmailProps } from "../src/templates/first-data";

export * from "../src/templates/first-data";

/** After a first import of one broker transaction, too old for the transactions list, into a portfolio (`sendFirstDataEmail`), on a server without a support inbox. */
function FirstDataPortfolioPreview(props: FirstDataEmailProps) {
  return <FirstDataEmail {...props} />;
}

FirstDataPortfolioPreview.PreviewProps = {
  language: "en",
  arrivedIn: "portfolios",
  ctaShows: "portfolio",
  ctaUrl: "https://app.wonder.money/en/portfolio/7",
  places: 1,
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  since: "2026-01-08T00:00:00.000Z",
  transactions: 1,
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies FirstDataEmailProps;

export default FirstDataPortfolioPreview;
