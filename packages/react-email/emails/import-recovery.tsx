import ImportRecoveryEmail, { type ImportRecoveryEmailProps } from "../src/templates/import-recovery";

export * from "../src/templates/import-recovery";

function ImportRecoveryPreview(props: ImportRecoveryEmailProps) {
  return <ImportRecoveryEmail {...props} />;
}

ImportRecoveryPreview.PreviewProps = {
  language: "en",
  recoveryUrl: "https://app.wonder.money/en",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies ImportRecoveryEmailProps;

export default ImportRecoveryPreview;
