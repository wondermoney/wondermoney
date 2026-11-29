import EmailVerificationEmail, { type EmailVerificationEmailProps } from "../src/templates/email-verification";

export * from "../src/templates/email-verification";

/** The email-verification link better-auth sends after an email and password sign-up. */
function EmailVerificationPreview(props: EmailVerificationEmailProps) {
  return <EmailVerificationEmail {...props} />;
}

EmailVerificationPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  verificationUrl: "https://api.wonder.money/api/auth/verify-email?token=EXAMPLE&callbackURL=https%3A%2F%2Fapp.wonder.money%2Fen",
} satisfies EmailVerificationEmailProps;

export default EmailVerificationPreview;
