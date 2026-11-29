import type { DataExportReadyEmailProps } from "../src/types";

import DataExportReadyPreview from "./data-export-ready";

/** The data export is ready, for a Portuguese account. */
function DataExportReadyPtPreview(props: DataExportReadyEmailProps) {
  return <DataExportReadyPreview {...props} />;
}

DataExportReadyPtPreview.PreviewProps = {
  ...DataExportReadyPreview.PreviewProps,
  language: "pt",
  downloadUrl: "https://app.wonder.money/pt/settings?tab=privacy",
  settingsUrl: "https://app.wonder.money/pt/settings?tab=privacy",
} satisfies DataExportReadyEmailProps;

export default DataExportReadyPtPreview;
