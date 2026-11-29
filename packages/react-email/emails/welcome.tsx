import WelcomeEmail, { type WelcomeEmailProps } from "../src/templates/welcome";

export * from "../src/templates/welcome";

/** Sent once when an account is created (`sendWelcomeEmail`), on a server with a support inbox. */
function WelcomePreview(props: WelcomeEmailProps) {
  return <WelcomeEmail {...props} />;
}

WelcomePreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  ctaUrl: "https://app.wonder.money/en/accounts",
  settingsUrl: "https://app.wonder.money/en/settings",
  unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=EXAMPLE",
  replyEnabled: true,
} satisfies WelcomeEmailProps;

export default WelcomePreview;
