import type { WelcomeEmailProps } from "../src/types";

import WelcomePreview from "./welcome";

/**
 * The welcome email for an account that joined someone else's household through an invite: whose
 * household it joined, no first-account steps, and a button that opens the app.
 */
function WelcomeHouseholdPreview(props: WelcomeEmailProps) {
  return <WelcomePreview {...props} />;
}

WelcomeHouseholdPreview.PreviewProps = {
  ...WelcomePreview.PreviewProps,
  firstName: "Tomás",
  householdOwnerName: "Marta",
  ctaUrl: "https://app.wonder.money/en",
} satisfies WelcomeEmailProps;

export default WelcomeHouseholdPreview;
