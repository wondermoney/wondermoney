import InternalAlertEmail, { type InternalAlertEmailProps } from "../src/templates/internal-alert";

export * from "../src/templates/internal-alert";

/** Team notice: in-app feedback from a signed-in person (`sendFeedbackEmail`); replies go to them. */
function InternalAlertFeedbackPreview(props: InternalAlertEmailProps) {
  return <InternalAlertEmail {...props} />;
}

InternalAlertFeedbackPreview.PreviewProps = {
  kind: "feedback",
  feedbackType: "feature_request",
  name: "Marta",
  email: "marta@example.com",
  page: "/en/budgets",
  message: "It would help to see last month's budget next to this one.",
} satisfies InternalAlertEmailProps;

export default InternalAlertFeedbackPreview;
