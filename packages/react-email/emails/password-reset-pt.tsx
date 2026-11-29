import type { PasswordResetEmailProps } from "../src/types";

import PasswordResetPreview from "./password-reset";

/** The password-reset link for a Portuguese account. */
function PasswordResetPtPreview(props: PasswordResetEmailProps) {
  return <PasswordResetPreview {...props} />;
}

PasswordResetPtPreview.PreviewProps = {
  ...PasswordResetPreview.PreviewProps,
  language: "pt",
  resetUrl: "https://api.wonder.money/api/auth/reset-password/EXAMPLE?callbackURL=https%3A%2F%2Fapp.wonder.money%2Fpt%2Fauth%2Freset",
} satisfies PasswordResetEmailProps;

export default PasswordResetPtPreview;
