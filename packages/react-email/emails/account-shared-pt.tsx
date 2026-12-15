import type { AccountSharedEmailProps } from "../src/types";

import AccountSharedPreview from "./account-shared";

/** Another member now sees one of your private accounts, for a Portuguese account. */
function AccountSharedPtPreview(props: AccountSharedEmailProps) {
  return <AccountSharedPreview {...props} />;
}

AccountSharedPtPreview.PreviewProps = {
  ...AccountSharedPreview.PreviewProps,
  language: "pt",
  accountName: "Conta à ordem conjunta",
  sharingUrl: "https://app.wonder.money/pt/accounts?edit=42",
  settingsUrl: "https://app.wonder.money/pt/settings",
} satisfies AccountSharedEmailProps;

export default AccountSharedPtPreview;
