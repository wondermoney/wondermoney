import AccountSharedEmail, { type AccountSharedEmailProps } from "../src/templates/account-shared";

export * from "../src/templates/account-shared";

/** Another member now sees one of your private accounts: they linked the same bank account (`sendAccountSharedEmail`). */
function AccountSharedPreview(props: AccountSharedEmailProps) {
  return <AccountSharedEmail {...props} />;
}

AccountSharedPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  memberName: "Rui",
  accountName: "Joint current account",
  sharingUrl: "https://app.wonder.money/en/accounts?edit=42",
  settingsUrl: "https://app.wonder.money/en/settings",
} satisfies AccountSharedEmailProps;

export default AccountSharedPreview;
