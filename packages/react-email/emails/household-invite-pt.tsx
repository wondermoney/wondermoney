import type { HouseholdInviteEmailProps } from "../src/types";

import HouseholdInvitePreview from "./household-invite";

/** A household invitation from a Portuguese account. */
function HouseholdInvitePtPreview(props: HouseholdInviteEmailProps) {
  return <HouseholdInvitePreview {...props} />;
}

HouseholdInvitePtPreview.PreviewProps = {
  ...HouseholdInvitePreview.PreviewProps,
  language: "pt",
  acceptUrl: "https://app.wonder.money/pt/join?token=EXAMPLE",
} satisfies HouseholdInviteEmailProps;

export default HouseholdInvitePtPreview;
