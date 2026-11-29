import InternalAlertEmail, { type InternalAlertEmailProps } from "../src/templates/internal-alert";

export * from "../src/templates/internal-alert";

/** Team notice: a new account signed up (`sendSignupEmail`). */
function InternalAlertSignupPreview(props: InternalAlertEmailProps) {
  return <InternalAlertEmail {...props} />;
}

InternalAlertSignupPreview.PreviewProps = {
  kind: "user_signup",
  userEmail: "marta@example.com",
  accountLanguage: "en",
} satisfies InternalAlertEmailProps;

export default InternalAlertSignupPreview;
