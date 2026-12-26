import type { useTranslations } from "next-intl";
import { z } from "zod";

import { newPasswordSchema } from "@/lib/auth/password-rules";
import { env } from "@/lib/utils/env";
import { canBypassRecaptchaForE2E } from "@/lib/utils/recaptcha-e2e-bypass";

export const createSignupFormSchema = (t: ReturnType<typeof useTranslations>) =>
  z.object({
    email: z.email(t("invalid-email")),
    inviteToken: z.string().optional(),
    password: newPasswordSchema(t),
  });

export type SignupFormSchema = z.infer<
  ReturnType<typeof createSignupFormSchema>
>;

/**
 * The request header a sign-up from a household invite carries the invite's token in. With
 * `SIGNUP_MODE=invite` the API admits a password sign-up only with it.
 */
export const INVITE_TOKEN_HEADER = "x-invite-token";

/**
 * The request header a sign-up carries its reCAPTCHA token in. With `SIGNUP_RECAPTCHA_ENABLED`
 * the API verifies it (better-auth's captcha plugin) and refuses a sign-up without one.
 */
export const CAPTCHA_RESPONSE_HEADER = "x-captcha-response";

// better-auth's signUp.email requires a non-empty `name`, but the signup
// form only collects email + password. Derive a reasonable default from the
// email's local part — users can rename themselves later in settings.
export function deriveNameFromEmail(email: string): string {
  return email.split("@")[0] || email;
}

/**
 * reCAPTCHA is optional: an instance without a site key (a self-hosted server, by default) has
 * no captcha to run, and signup must not fail for want of one.
 */
export function isRecaptchaConfigured() {
  return Boolean(env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY);
}

/** How long a submit waits for a reCAPTCHA script still loading before calling it unavailable. */
export const RECAPTCHA_SCRIPT_WAIT_MS = 5_000;

export function canBypassRecaptchaClientFailure() {
  return canBypassRecaptchaForE2E({
    appUrl: env.NEXT_PUBLIC_APP_URL,
    bypassFlag: env.NEXT_PUBLIC_E2E_BYPASS_RECAPTCHA,
    vercelEnv: env.NEXT_PUBLIC_VERCEL_ENV,
  });
}
