import MonthlyStory, {
  type MonthlyStoryProps,
} from "../src/templates/monthly-story";

export * from "../src/templates/monthly-story";

function MonthlyStoryPreview(props: MonthlyStoryProps) {
  return <MonthlyStory {...props} />;
}

MonthlyStoryPreview.PreviewProps = {
  status: "sufficient",
  language: "en",
  firstName: "Marta",
  monthLabel: "July 2026",
  // The one text the API writes: a model's narrative, or its fallback.
  narrativeSentences: [
    "July cost €420 more than usual.",
    "Travel and eating out explain most of the increase.",
    "Your savings rate went from 28% to 19%.",
  ],
  formattedIncomeBaseline: "€2,400.00",
  formattedIncomeSubject: "€2,400.00",
  formattedSpendingBaseline: "€1,680.00",
  formattedSpendingSubject: "€2,100.00",
  categoryDeltas: [
    { categoryName: "Travel", direction: "increase", formattedBaselineAmount: "€80.00", formattedSubjectAmount: "€310.00", formattedDelta: "€230.00" },
    { categoryName: "Eating out", direction: "increase", formattedBaselineAmount: "€140.00", formattedSubjectAmount: "€260.00", formattedDelta: "€120.00" },
  ],
  recurringChanges: [
    { displayName: "Streaming service", kind: "changed", formattedPreviousAmount: "€12.99", formattedNewAmount: "€14.99" },
    { displayName: "Gym", kind: "new", formattedNewAmount: "€39.90" },
  ],
  budgetPressure: "near",
  savingsRateMetric: { formattedValue: "19%", formattedBaseline: "28%", tone: "negative" },
  netWorthMetric: { formattedValue: "€51,240.00", tone: "positive" },
  ctaUrl: "https://app.wonder.money/en/reports",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/en/about/privacy-policy",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies MonthlyStoryProps;

export default MonthlyStoryPreview;
