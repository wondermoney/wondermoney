import type { BankRecoveryEmailProps } from "../src/types";

import BankRecoveryPreview from "./bank-recovery";

/** The bank recovery nudge on a server without a support inbox: it does not offer help by reply. */
function BankRecoveryNoReplyPreview(props: BankRecoveryEmailProps) {
  return <BankRecoveryPreview {...props} />;
}

BankRecoveryNoReplyPreview.PreviewProps = {
  ...BankRecoveryPreview.PreviewProps,
  replyEnabled: false,
} satisfies BankRecoveryEmailProps;

export default BankRecoveryNoReplyPreview;
