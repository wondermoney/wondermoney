import BankKeySetupLinkEmail, { type BankKeySetupLinkEmailProps } from "../src/templates/bank-key-setup-link";

export * from "../src/templates/bank-key-setup-link";

/** The link to the web's bank key setup, asked for in the mobile app (`sendBankKeySetupLinkEmail`). */
function BankKeySetupLinkPreview(props: BankKeySetupLinkEmailProps) {
  return <BankKeySetupLinkEmail {...props} />;
}

BankKeySetupLinkPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  setupUrl: "https://app.wonder.money/en?bankKeyStep=create_application&bankKeyHandoff=email",
  settingsUrl: "https://app.wonder.money/en/settings",
} satisfies BankKeySetupLinkEmailProps;

export default BankKeySetupLinkPreview;
