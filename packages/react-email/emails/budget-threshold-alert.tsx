import BudgetThresholdAlert, {
  type BudgetThresholdAlertProps,
} from "../src/templates/budget-threshold-alert";

export * from "../src/templates/budget-threshold-alert";

function BudgetThresholdAlertPreview(props: BudgetThresholdAlertProps) {
  return <BudgetThresholdAlert {...props} />;
}

BudgetThresholdAlertPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  periodLabel: "July 2026",
  items: [
    {
      budgetName: "Home",
      categoryName: "Groceries",
      state: "over",
      threshold: 100,
      formattedPercentageUsed: "107%",
      formattedSpent: "€428.30",
      formattedBudgeted: "€400.00",
      formattedRemainingOrOver: "€28.30",
    },
    {
      budgetName: "Monthly costs",
      categoryName: "Transport",
      state: "at_limit",
      threshold: 100,
      formattedPercentageUsed: "100%",
      formattedSpent: "€120.00",
      formattedBudgeted: "€120.00",
      formattedRemainingOrOver: "€0.00",
    },
    {
      budgetName: "Family",
      categoryName: "Activities",
      state: "near",
      threshold: 80,
      formattedPercentageUsed: "80%",
      formattedSpent: "€72.00",
      formattedBudgeted: "€90.00",
      formattedRemainingOrOver: "€18.00",
    },
    {
      budgetName: "Home",
      categoryName: "Eating out",
      state: "near",
      threshold: 80,
      formattedPercentageUsed: "83%",
      formattedSpent: "€82.50",
      formattedBudgeted: "€100.00",
      formattedRemainingOrOver: "€17.50",
    },
  ],
  ctaUrl: "https://app.wonder.money/en/budgets",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/en/about/privacy-policy",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies BudgetThresholdAlertProps;

export default BudgetThresholdAlertPreview;
