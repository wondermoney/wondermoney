import QuietCheckInEmail, { type QuietCheckInEmailProps } from "../src/templates/quiet-check-in";

export * from "../src/templates/quiet-check-in";

function QuietCheckInPreview(props: QuietCheckInEmailProps) {
  return <QuietCheckInEmail {...props} />;
}

QuietCheckInPreview.PreviewProps = {
  language: "en",
  ctaUrl: "https://app.wonder.money/en",
  settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
} satisfies QuietCheckInEmailProps;

export default QuietCheckInPreview;
