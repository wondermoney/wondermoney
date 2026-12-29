import type { BankKeySetupLinkEmailProps } from "../src/types";

import BankKeySetupLinkPreview from "./bank-key-setup-link";

/** The link to the web's bank key setup, for a Portuguese account. */
function BankKeySetupLinkPtPreview(props: BankKeySetupLinkEmailProps) {
  return <BankKeySetupLinkPreview {...props} />;
}

BankKeySetupLinkPtPreview.PreviewProps = {
  ...BankKeySetupLinkPreview.PreviewProps,
  language: "pt",
  setupUrl: "https://app.wonder.money/pt?bankKeyStep=create_application&bankKeyHandoff=email",
  settingsUrl: "https://app.wonder.money/pt/settings",
} satisfies BankKeySetupLinkEmailProps;

export default BankKeySetupLinkPtPreview;
