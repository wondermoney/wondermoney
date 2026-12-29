import HouseholdMemberRemovedEmail, { type HouseholdMemberRemovedEmailProps } from "../src/templates/household-member-removed";

export * from "../src/templates/household-member-removed";

/** Sent to a member removed from a household by an owner or admin. */
function HouseholdMemberRemovedPreview(props: HouseholdMemberRemovedEmailProps) {
  return <HouseholdMemberRemovedEmail {...props} />;
}

HouseholdMemberRemovedPreview.PreviewProps = {
  language: "en",
  firstName: "Rui",
  signedOut: true,
} satisfies HouseholdMemberRemovedEmailProps;

export default HouseholdMemberRemovedPreview;
