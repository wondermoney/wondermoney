import HouseholdInviteAcceptedEmail, { type HouseholdInviteAcceptedEmailProps } from "../src/templates/household-invite-accepted";

export * from "../src/templates/household-invite-accepted";

/** Sent to the inviter when the invited person joins the household. */
function HouseholdInviteAcceptedPreview(props: HouseholdInviteAcceptedEmailProps) {
  return <HouseholdInviteAcceptedEmail {...props} />;
}

HouseholdInviteAcceptedPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  memberName: "Rui",
  accountsUrl: "https://app.wonder.money/en/accounts",
  settingsUrl: "https://app.wonder.money/en/settings",
} satisfies HouseholdInviteAcceptedEmailProps;

export default HouseholdInviteAcceptedPreview;
