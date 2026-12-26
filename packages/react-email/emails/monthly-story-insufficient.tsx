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
  month: {
    formattedIncome: "€2,400.00",
    formattedSpending: "€1,830.00",
    topCategories: [
      { categoryName: "Rent", formattedAmount: "€850.00" },
      { categoryName: "Groceries", formattedAmount: "€312.40" },
      { categoryName: "Restaurants", formattedAmount: "€148.20" },
    ],
  },
  ctaUrl: "https://app.wonder.money/en/reports",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/en/about/privacy-policy",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies MonthlyStoryInsufficientDataProps;

export default MonthlyStoryInsufficientPreview;
