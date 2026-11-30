import type { SecurityAlertEmailProps } from "../src/types";

import SecurityAlertPreview from "./security-alert";

/** A sign-in from the mobile app on a phone the account has not been used on recently, for a Portuguese account. */
function SecurityAlertPtPreview(props: SecurityAlertEmailProps) {
  return <SecurityAlertPreview {...props} />;
}

SecurityAlertPtPreview.PreviewProps = {
  ...SecurityAlertPreview.PreviewProps,
  language: "pt",
  firstName: "Tomás",
  device: { kind: "app", os: "Android" },
  securityUrl: "https://app.wonder.money/pt/settings?tab=security",
} satisfies SecurityAlertEmailProps;

export default SecurityAlertPtPreview;
