import type { ApiTokenExpiryEmailProps } from "../src/types";

import ApiTokenExpiryPreview from "./api-token-expiry";

/** An API token expires in a week, for a Portuguese account. */
function ApiTokenExpiryPtPreview(props: ApiTokenExpiryEmailProps) {
  return <ApiTokenExpiryPreview {...props} />;
}

ApiTokenExpiryPtPreview.PreviewProps = {
  ...ApiTokenExpiryPreview.PreviewProps,
  language: "pt",
  tokenName: "Folha de orçamento",
  settingsUrl: "https://app.wonder.money/pt/settings?tab=api-tokens",
} satisfies ApiTokenExpiryEmailProps;

export default ApiTokenExpiryPtPreview;
