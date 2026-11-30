import AccountDeletedEmail, { type AccountDeletedEmailProps } from "../src/templates/account-deleted";

export * from "../src/templates/account-deleted";

/** The account was deleted, as its owner asked (`sendAccountDeletedConfirmationEmail`). */
function AccountDeletedPreview(props: AccountDeletedEmailProps) {
  return <AccountDeletedEmail {...props} />;
}

AccountDeletedPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  replyEnabled: true,
} satisfies AccountDeletedEmailProps;

export default AccountDeletedPreview;
