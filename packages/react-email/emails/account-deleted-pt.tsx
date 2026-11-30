import type { AccountDeletedEmailProps } from "../src/types";

import AccountDeletedPreview from "./account-deleted";

/** The account deletion confirmation, for a Portuguese account. */
function AccountDeletedPtPreview(props: AccountDeletedEmailProps) {
  return <AccountDeletedPreview {...props} />;
}

AccountDeletedPtPreview.PreviewProps = {
  ...AccountDeletedPreview.PreviewProps,
  language: "pt",
} satisfies AccountDeletedEmailProps;

export default AccountDeletedPtPreview;
