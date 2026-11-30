import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** Two-factor authentication was turned off from a browser the user agent did not name. */
function SecurityAlertTwoFactorOffPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

SecurityAlertTwoFactorOffPreview.PreviewProps = {
  ...SecurityAlertPreview.PreviewProps,
  event: "two_factor_disabled",
  device: { kind: "browser", os: "Linux" },
} satisfies SecurityAlertEmailProps;

export default SecurityAlertTwoFactorOffPreview;
