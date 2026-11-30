import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** A password was added, through a reset, to an account that signed in with Google only. */
function SecurityAlertPasswordSetPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

SecurityAlertPasswordSetPreview.PreviewProps = {
  ...SecurityAlertPreview.PreviewProps,
  event: "password_set",
  device: { kind: "browser", browser: "Chrome", os: "Android" },
} satisfies SecurityAlertEmailProps;

export default SecurityAlertPasswordSetPreview;
