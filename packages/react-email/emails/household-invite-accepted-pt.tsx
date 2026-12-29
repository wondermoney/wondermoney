import type { HouseholdInviteAcceptedEmailProps } from "../src/types";

import HouseholdInviteAcceptedPreview from "./household-invite-accepted";

/** Sent to the inviter when the invited person joins the household, for a Portuguese account. */
function HouseholdInviteAcceptedPtPreview(props: HouseholdInviteAcceptedEmailProps) {
  return <HouseholdInviteAcceptedPreview {...props} />;
}

HouseholdInviteAcceptedPtPreview.PreviewProps = {
  ...HouseholdInviteAcceptedPreview.PreviewProps,
  language: "pt",
  accountsUrl: "https://app.wonder.money/pt/accounts",
  settingsUrl: "https://app.wonder.money/pt/settings",
} satisfies HouseholdInviteAcceptedEmailProps;

export default HouseholdInviteAcceptedPtPreview;
