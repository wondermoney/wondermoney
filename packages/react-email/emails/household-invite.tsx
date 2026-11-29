import HouseholdInviteEmail, { type HouseholdInviteEmailProps } from "../src/templates/household-invite";

export * from "../src/templates/household-invite";

/** An invitation to join a household, sent to an address with no account yet. */
function HouseholdInvitePreview(props: HouseholdInviteEmailProps) {
  return <HouseholdInviteEmail {...props} />;
}

HouseholdInvitePreview.PreviewProps = {
  language: "en",
  inviterName: "Marta",
  acceptUrl: "https://app.wonder.money/en/join?token=EXAMPLE",
  expiresInDays: 7,
} satisfies HouseholdInviteEmailProps;

export default HouseholdInvitePreview;
