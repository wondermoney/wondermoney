import PasswordResetEmail, { type PasswordResetEmailProps } from "../src/templates/password-reset";

export * from "../src/templates/password-reset";

/** The password-reset link better-auth sends. */
function PasswordResetPreview(props: PasswordResetEmailProps) {
  return <PasswordResetEmail {...props} />;
}

PasswordResetPreview.PreviewProps = {
  language: "en",
  firstName: "Marta",
  resetUrl: "https://api.wonder.money/api/auth/reset-password/EXAMPLE?callbackURL=https%3A%2F%2Fapp.wonder.money%2Fen%2Fauth%2Freset",
} satisfies PasswordResetEmailProps;

export default PasswordResetPreview;
