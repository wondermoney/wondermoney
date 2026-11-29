import BankRecoveryEmail, { type BankRecoveryEmailProps } from "../src/templates/bank-recovery";

export * from "../src/templates/bank-recovery";

/** A bank connection the person started did not finish (`sendBankRecoveryEmail`). */
function BankRecoveryPreview(props: BankRecoveryEmailProps) {
  return <BankRecoveryEmail {...props} />;
}

BankRecoveryPreview.PreviewProps = {
  language: "en",
  bankName: "Example Bank",
  recoveryUrl: "https://app.wonder.money/en/accounts",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies BankRecoveryEmailProps;

export default BankRecoveryPreview;
