import type { EmailVerificationEmailProps } from "../src/types";

import EmailVerificationPreview from "./email-verification";

/** The email-verification link for a Portuguese account. */
function EmailVerificationPtPreview(props: EmailVerificationEmailProps) {
  return <EmailVerificationPreview {...props} />;
}

EmailVerificationPtPreview.PreviewProps = {
  ...EmailVerificationPreview.PreviewProps,
  language: "pt",
  verificationUrl: "https://api.wonder.money/api/auth/verify-email?token=EXAMPLE&callbackURL=https%3A%2F%2Fapp.wonder.money%2Fpt",
} satisfies EmailVerificationEmailProps;

export default EmailVerificationPtPreview;
