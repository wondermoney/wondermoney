import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** A passkey was added. */
function SecurityAlertPasskeyAddedPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

SecurityAlertPasskeyAddedPreview.PreviewProps = {
  ...SecurityAlertPreview.PreviewProps,
  event: "passkey_added",
  device: { kind: "browser", browser: "Edge", os: "Windows" },
} satisfies SecurityAlertEmailProps;

export default SecurityAlertPasskeyAddedPreview;
