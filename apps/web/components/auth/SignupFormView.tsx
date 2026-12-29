"use client";

import { RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import type { SubmitHandler, UseFormReturn } from "react-hook-form";

import { Alert, AlertDescription } from "@/components/ui/Alert";
import { PasswordInput } from "@/components/ui/PasswordInput";
import type { RecaptchaFailureKind } from "@/lib/auth/recaptcha";

import { Button } from "../ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../ui/Form";
import { Input } from "../ui/input";
import { OidcSignInButton } from "./OidcSignInButton";
import type { SignupFormSchema } from "./signup-form-contract";

const RECAPTCHA_FAILURE_MESSAGES = {
  blocked: "signup-recaptcha-blocked",
  network: "signup-recaptcha-network",
  rejected: "signup-recaptcha-rejected",
  unavailable: "signup-recaptcha-unavailable",
} as const satisfies Record<RecaptchaFailureKind, string>;

type SignupFormViewProps = {
  readonly form: UseFormReturn<SignupFormSchema>;
  readonly hideGoogle?: boolean;
  readonly hydrated: boolean;
  /** A household invite, carried through single sign-on so the new account joins it. */
  readonly inviteToken?: string;
  readonly locale: string;
  readonly lockedEmail?: string;
  /** The single sign-on provider, when the server has one. */
  readonly oidc?: null | { name: string };
  readonly onGoogleSignup: () => Promise<void>;
  /** Called with the single sign-on callback URL as that signup starts (OidcSignInButton). */
  readonly onOidcSignup?: (callbackURL: URL) => void;
  readonly onRecaptchaRetry?: () => void;
  readonly onSubmit: SubmitHandler<SignupFormSchema>;
  /** False under `OIDC_ONLY`: accounts come only through the provider. */
  readonly passwordSignIn?: boolean;
  /** Why the last attempt's security check failed, shown with a retry until the next one. */
  readonly recaptchaFailure?: RecaptchaFailureKind | null;
  /** The submit button's label, when it is not the usual "Join now". */
  readonly submitLabel?: string;
};

export function SignupFormView({
  form,
  hideGoogle,
  hydrated,
  inviteToken,
  locale,
  lockedEmail,
  oidc = null,
  onGoogleSignup,
  onOidcSignup,
  onRecaptchaRetry,
  onSubmit,
  passwordSignIn = true,
  recaptchaFailure = null,
  submitLabel,
}: SignupFormViewProps) {
  const t = useTranslations();
  // With password sign-up on, single sign-on sits with Google under "Or continue with"; under
  // OIDC_ONLY it is the only way in.
  const oidcWithOthers = oidc !== null && passwordSignIn;

  return (
    <div className="mt-6">
      {!passwordSignIn && oidc && (
        <div className="space-y-6">
          <p className="text-muted-foreground text-sm leading-6">
            {t("sso-only-notice", { provider: oidc.name })}
          </p>
          <OidcSignInButton
            primary
            disabled={!hydrated}
            inviteToken={inviteToken}
            locale={locale}
            name={oidc.name}
            onSignupStart={onOidcSignup}
          />
        </div>
      )}
      {passwordSignIn && (
        <Form {...form}>
          <form
            className="space-y-4"
            method="post"
            onSubmit={form.handleSubmit(onSubmit)}
          >
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("email")}</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder={t("email")}
                      required
                      autoComplete="email"
                      autoFocus={!lockedEmail}
                      readOnly={Boolean(lockedEmail)}
                      className="bg-card"
                      disabled={!hydrated || form.formState.isSubmitting}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("password")}</FormLabel>
                  <FormControl>
                    <PasswordInput
                      placeholder={t("password")}
                      required
                      autoComplete="current-password"
                      wrapperClassName="bg-card"
                      disabled={!hydrated || form.formState.isSubmitting}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {recaptchaFailure && (
              <Alert variant="destructive" className="space-y-3">
                <AlertDescription>
                  {t(RECAPTCHA_FAILURE_MESSAGES[recaptchaFailure])}
                </AlertDescription>
                {/* Secondary: a neutral action inside a red alert, above the violet submit
                    (DESIGN.md, Buttons: outline is primary-tinted and wants attention). */}
                {onRecaptchaRetry && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-fit"
                    disabled={form.formState.isSubmitting}
                    onClick={onRecaptchaRetry}
                  >
                    <RotateCw className="icon-control" aria-hidden />
                    {t("try-again")}
                  </Button>
                )}
              </Alert>
            )}
            <Button
              type="submit"
              className="w-full font-semibold"
              loading={form.formState.isSubmitting}
              disabled={!hydrated || form.formState.isSubmitting}
            >
              {submitLabel ?? t("join-now")}
            </Button>
          </form>
        </Form>
      )}

      {(!hideGoogle || oidcWithOthers) && (
        <div className="mt-8">
          <div className="relative">
            <div
              className="absolute inset-0 flex items-center"
              aria-hidden="true"
            >
              <div className="border-border w-full border-t" />
            </div>
            <div className="relative flex justify-center text-sm leading-6 font-medium">
              <span className="bg-muted text-muted-foreground px-6">
                {t("or-continue-with")}
              </span>
            </div>
          </div>

          <div className="mt-6 space-y-4">
            {oidcWithOthers && (
              <OidcSignInButton
                disabled={!hydrated}
                inviteToken={inviteToken}
                locale={locale}
                name={oidc.name}
                onSignupStart={onOidcSignup}
              />
            )}
            {!hideGoogle && (
              <Button
                variant="secondary"
                className="flex w-full items-center justify-center gap-3"
                onClick={onGoogleSignup}
              >
                <svg className="size-5" aria-hidden="true" viewBox="0 0 24 24">
                  <path
                    d="M12.0003 4.75C13.7703 4.75 15.3553 5.36002 16.6053 6.54998L20.0303 3.125C17.9502 1.19 15.2353 0 12.0003 0C7.31028 0 3.25527 2.69 1.28027 6.60998L5.27028 9.70498C6.21525 6.86002 8.87028 4.75 12.0003 4.75Z"
                    fill="#EA4335"
                  />
                  <path
                    d="M23.49 12.275C23.49 11.49 23.415 10.73 23.3 10H12V14.51H18.47C18.18 15.99 17.34 17.25 16.08 18.1L19.945 21.1C22.2 19.01 23.49 15.92 23.49 12.275Z"
                    fill="#4285F4"
                  />
                  <path
                    d="M5.26498 14.2949C5.02498 13.5699 4.88501 12.7999 4.88501 11.9999C4.88501 11.1999 5.01998 10.4299 5.26498 9.7049L1.275 6.60986C0.46 8.22986 0 10.0599 0 11.9999C0 13.9399 0.46 15.7699 1.28 17.3899L5.26498 14.2949Z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12.0004 24.0001C15.2404 24.0001 17.9654 22.935 19.9454 21.095L16.0804 18.095C15.0054 18.82 13.6204 19.245 12.0004 19.245C8.8704 19.245 6.21537 17.135 5.2654 14.29L1.27539 17.385C3.25539 21.31 7.3104 24.0001 12.0004 24.0001Z"
                    fill="#34A853"
                  />
                </svg>
                <span className="text-sm leading-6 font-semibold">
                  {t("google")}
                </span>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
