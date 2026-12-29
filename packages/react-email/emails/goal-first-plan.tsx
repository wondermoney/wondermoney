import GoalFirstPlanEmail, { type GoalFirstPlanEmailProps } from "../src/templates/goal-first-plan";

export * from "../src/templates/goal-first-plan";

function GoalFirstPlanPreview(props: GoalFirstPlanEmailProps) {
  return <GoalFirstPlanEmail {...props} />;
}

GoalFirstPlanPreview.PreviewProps = {
  language: "en",
  step: "budget",
  ctaUrl: "https://app.wonder.money/en/budgets/wizard/visibility?from=spending",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies GoalFirstPlanEmailProps;

export default GoalFirstPlanPreview;
