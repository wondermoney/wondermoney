import LifecycleTipEmail, { type LifecycleTipEmailProps } from "../src/templates/lifecycle-tip";

export * from "../src/templates/lifecycle-tip";

function LifecycleTipPreview(props: LifecycleTipEmailProps) {
  return <LifecycleTipEmail {...props} />;
}

LifecycleTipPreview.PreviewProps = {
  language: "en",
  campaign: "first_data",
  ctaUrl: "https://app.example.test/en",
  settingsUrl: "https://app.example.test/en/settings?tab=notifications",
  unsubscribeUrl: "https://app.example.test/en/unsubscribe?token=EXAMPLE",
} satisfies LifecycleTipEmailProps;

export default LifecycleTipPreview;
