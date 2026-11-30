import SecurityAlertEmail, { type SecurityAlertEmailProps } from "../src/templates/security-alert";

export * from "../src/templates/security-alert";

/** A sign-in from a browser the account has not been used on recently (`sendSecurityEmailOnce`). */
function SecurityAlertPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertEmail {...props} />;
}

SecurityAlertPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  event: "new_sign_in",
  occurredAt: "2026-11-30T14:05:00.000Z",
  device: { kind: "browser", browser: "Firefox", os: "Windows" },
  replyEnabled: true,
  securityUrl: "https://app.wonder.money/en/settings?tab=security",
} satisfies SecurityAlertEmailProps;

export default SecurityAlertPreview;
