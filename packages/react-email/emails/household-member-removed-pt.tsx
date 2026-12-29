import type { HouseholdMemberRemovedEmailProps } from "../src/types";

import HouseholdMemberRemovedPreview from "./household-member-removed";

/** Sent to a member removed from a household by an owner or admin, for a Portuguese account. */
function HouseholdMemberRemovedPtPreview(props: HouseholdMemberRemovedEmailProps) {
  return <HouseholdMemberRemovedPreview {...props} />;
}

HouseholdMemberRemovedPtPreview.PreviewProps = {
  ...HouseholdMemberRemovedPreview.PreviewProps,
  language: "pt",
} satisfies HouseholdMemberRemovedEmailProps;

export default HouseholdMemberRemovedPtPreview;
