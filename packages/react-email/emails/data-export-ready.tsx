import DataExportReadyEmail, { type DataExportReadyEmailProps } from "../src/templates/data-export-ready";

export * from "../src/templates/data-export-ready";

/** The data export the person asked for is stored (`sendDataExportReadyEmail`). */
function DataExportReadyPreview(props: DataExportReadyEmailProps) {
  return <DataExportReadyEmail {...props} />;
}

DataExportReadyPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  downloadUrl: "https://app.wonder.money/en/settings?tab=privacy",
  settingsUrl: "https://app.wonder.money/en/settings?tab=privacy",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
} satisfies DataExportReadyEmailProps;

export default DataExportReadyPreview;
