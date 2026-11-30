import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** A passkey was removed, from a device whose user agent said nothing usable: no device line. */
function SecurityAlertPasskeyRemovedPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

const { device: _device, ...withoutDevice } = SecurityAlertPreview.PreviewProps;

SecurityAlertPasskeyRemovedPreview.PreviewProps = {
  ...withoutDevice,
  event: "passkey_removed",
} satisfies SecurityAlertEmailProps;

export default SecurityAlertPasskeyRemovedPreview;
