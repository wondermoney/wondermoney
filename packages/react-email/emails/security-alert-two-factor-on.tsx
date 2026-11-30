import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** Two-factor authentication was turned on in the mobile app. */
function SecurityAlertTwoFactorOnPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

SecurityAlertTwoFactorOnPreview.PreviewProps = {
  ...SecurityAlertPreview.PreviewProps,
  event: "two_factor_enabled",
  device: { kind: "app", os: "iOS" },
} satisfies SecurityAlertEmailProps;

export default SecurityAlertTwoFactorOnPreview;
