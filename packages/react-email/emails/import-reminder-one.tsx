import ImportReminderEmail, { type ImportReminderEmailProps } from "../src/templates/import-reminder";

export * from "../src/templates/import-reminder";

/** To someone with one account kept by statement imports: its name in the sentence, and a button. */
function ImportReminderOnePreview(props: ImportReminderEmailProps) {
  return <ImportReminderEmail {...props} />;
}

ImportReminderOnePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  accounts: [
    { importUrl: "https://app.wonder.money/en/accounts/12?start=import", name: "Everyday account" },
  ],
  month: "2026-12-01",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies ImportReminderEmailProps;

export default ImportReminderOnePreview;
