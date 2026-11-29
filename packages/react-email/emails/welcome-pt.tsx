import type { WelcomeEmailProps } from "../src/types";

import WelcomePreview from "./welcome";

/** The welcome email for a Portuguese account. */
function WelcomePtPreview(props: WelcomeEmailProps) {
  return <WelcomePreview {...props} />;
}

WelcomePtPreview.PreviewProps = {
  ...WelcomePreview.PreviewProps,
  language: "pt",
  ctaUrl: "https://app.wonder.money/pt/accounts",
  settingsUrl: "https://app.wonder.money/pt/settings",
} satisfies WelcomeEmailProps;

export default WelcomePtPreview;
