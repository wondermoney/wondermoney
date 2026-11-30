import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** The password was changed in the settings, on a server without a support inbox. */
function SecurityAlertPasswordChangedPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

SecurityAlertPasswordChangedPreview.PreviewProps = {
  ...SecurityAlertPreview.PreviewProps,
  event: "password_changed",
  device: { kind: "browser", browser: "Safari", os: "macOS" },
  replyEnabled: false,
} satisfies SecurityAlertEmailProps;

export default SecurityAlertPasswordChangedPreview;
