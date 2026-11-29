import InternalAlertEmail, { type InternalAlertEmailProps } from "../src/templates/internal-alert";

export * from "../src/templates/internal-alert";

/** Team notice: a message from the support form (`sendSupportEmail`). */
function InternalAlertSupportPreview(props: InternalAlertEmailProps) {
  return <InternalAlertEmail {...props} />;
}

InternalAlertSupportPreview.PreviewProps = {
  kind: "support_request",
  name: "Marta",
  email: "marta@example.com",
  message: "I can't find where to change the currency of an account.\nIs it in Settings?",
} satisfies InternalAlertEmailProps;

export default InternalAlertSupportPreview;
