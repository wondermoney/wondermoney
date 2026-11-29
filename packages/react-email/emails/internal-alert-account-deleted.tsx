import InternalAlertEmail, { type InternalAlertEmailProps } from "../src/templates/internal-alert";

export * from "../src/templates/internal-alert";

/** Team notice: an account was deleted (`sendAccountDeletedEmail`). */
function InternalAlertAccountDeletedPreview(props: InternalAlertEmailProps) {
  return <InternalAlertEmail {...props} />;
}

InternalAlertAccountDeletedPreview.PreviewProps = {
  kind: "account_deleted",
  appuserKey: 4821,
  userEmail: "marta@example.com",
  deletedAt: "2026-11-29T10:15:00.000Z",
} satisfies InternalAlertEmailProps;

export default InternalAlertAccountDeletedPreview;
