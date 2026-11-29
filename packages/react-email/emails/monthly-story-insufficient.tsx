import MonthlyStory, { type MonthlyStoryInsufficientDataProps } from "../src/templates/monthly-story";

/** The monthly story before there is enough history to compare a month with the usual. */
function MonthlyStoryInsufficientPreview(props: MonthlyStoryInsufficientDataProps) {
  return <MonthlyStory {...props} />;
}

MonthlyStoryInsufficientPreview.PreviewProps = {
  status: "insufficient",
  language: "en",
  firstName: "Marta",
  monthLabel: "July 2026",
  monthsAvailable: 1,
  monthsNeeded: 2,
  reason: "insufficient_history",
  formattedIncomeSubject: "€2,400.00",
  formattedSpendingSubject: "€1,830.00",
  ctaUrl: "https://app.wonder.money/en/reports",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/en/about/privacy-policy",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies MonthlyStoryInsufficientDataProps;

export default MonthlyStoryInsufficientPreview;
