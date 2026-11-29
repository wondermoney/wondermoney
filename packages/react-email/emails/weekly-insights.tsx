import WeeklyInsights, {
  type WeeklyInsightsProps,
} from "../src/templates/weekly-insights";

export * from "../src/templates/weekly-insights";

function WeeklyInsightsPreview(props: WeeklyInsightsProps) {
  return <WeeklyInsights {...props} />;
}

WeeklyInsightsPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  week: { start: "2026-07-05T23:00:00.000Z", end: "2026-07-12T23:00:00.000Z", timeZone: "Europe/Lisbon" },
  formattedTotalSpending: "€436.80",
  previousWeekChangePercent: -8.04,
  topCategoryDisplay: "Food · Groceries",
  formattedTopCategoryAmount: "€168.45",
  budgetSummary: { status: "near" },
  ctaUrl: "https://app.wonder.money/en",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/en/about/privacy-policy",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies WeeklyInsightsProps;

export default WeeklyInsightsPreview;
