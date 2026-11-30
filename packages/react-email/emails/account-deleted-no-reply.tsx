import type { AccountDeletedEmailProps } from "../src/types";

import AccountDeletedPreview from "./account-deleted";

/** The account deletion confirmation on a server without a support inbox: no offer of help by reply. */
function AccountDeletedNoReplyPreview(props: AccountDeletedEmailProps) {
  return <AccountDeletedPreview {...props} />;
}

AccountDeletedNoReplyPreview.PreviewProps = {
  ...AccountDeletedPreview.PreviewProps,
  replyEnabled: false,
} satisfies AccountDeletedEmailProps;

export default AccountDeletedNoReplyPreview;
