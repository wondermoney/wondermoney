import ImportReminderEmail, { type ImportReminderEmailProps } from "../src/templates/import-reminder";

export * from "../src/templates/import-reminder";

/** To someone with two accounts kept by statement imports (`sendImportReminderEmail`). */
function ImportReminderPreview(props: ImportReminderEmailProps) {
  return <ImportReminderEmail {...props} />;
}

ImportReminderPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  accounts: [
    { importUrl: "https://app.wonder.money/en/accounts/12?start=import", name: "Everyday account" },
    { importUrl: "https://app.wonder.money/en/accounts/15?start=import", name: "Savings" },
  ],
  month: "2026-12-01",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies ImportReminderEmailProps;

export default ImportReminderPreview;
