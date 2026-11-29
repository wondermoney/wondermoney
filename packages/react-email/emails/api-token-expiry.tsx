import ApiTokenExpiryEmail, { type ApiTokenExpiryEmailProps } from "../src/templates/api-token-expiry";

export * from "../src/templates/api-token-expiry";

/** A personal API token expires in a week (`sendApiTokenExpiryEmail`). */
function ApiTokenExpiryPreview(props: ApiTokenExpiryEmailProps) {
  return <ApiTokenExpiryEmail {...props} />;
}

ApiTokenExpiryPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  tokenName: "Budget spreadsheet",
  expiresAt: "2026-12-06T09:30:00.000Z",
  settingsUrl: "https://app.wonder.money/en/settings?tab=api-tokens",
} satisfies ApiTokenExpiryEmailProps;

export default ApiTokenExpiryPreview;
