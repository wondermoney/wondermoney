"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { SubmitHandler, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { PasswordInput } from "@/components/ui/PasswordInput";
import { Link } from "@/i18n/navigation";
import {
  useConfirmedFeature,
  useFeature,
  useOidcProvider,
} from "@/lib/api/instance/useInstance";
import { authClient } from "@/lib/auth/client";
import { completeAuthAndRedirect } from "@/lib/auth/complete-auth";
import { markPasskeyOfferPending } from "@/lib/auth/passkey-offer";
import {
  browserSupportsPasskeyAutofill,
  browserSupportsPasskeys,
  isPasskeyCancelled,
  signInWithPasskey,
} from "@/lib/auth/passkeys";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import { getCallbackURL } from "@/lib/utils/url";

import { Button } from "../ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../ui/Form";
import { Input } from "../ui/input";
import { DemoSignInButton } from "./DemoSignInButton";
import { OidcSignInButton } from "./OidcSignInButton";

// The length of a new password is sign-up's rule. Here a short one is only a wrong password, and
// the server answers it like any other. An empty one is stopped by the field's `required`.
const createFormSchema = (t: (key: string) => string) =>
  z.object({ email: z.email(t("invalid-email")), password: z.string() });

type FormSchema = z.infer<ReturnType<typeof createFormSchema>>;

// better-auth's twoFactorClient rewrites a pending-2FA sign-in response to
// `{ twoFactorRedirect: true, twoFactorMethods }` instead of the normal
// `{ redirect, token, user }` shape — not reflected in signIn.email's
// declared return type, since that's a runtime-only plugin behavior.
type SignInEmailResult = {
  readonly twoFactorRedirect?: boolean;
};

interface LoginFormProps {
  /** Start the demo on arrival (`?demo=1`), when the server offers one. */
  autoStartDemo?: boolean;
  nextParam?: string | null;
}

export default function LoginForm({
  autoStartDemo = false,
  nextParam,
}: LoginFormProps = {}) {
  const t = useTranslations();
  // Without Google credentials on the API the sign-in call fails with PROVIDER_NOT_FOUND.
  const googleSignIn = useConfirmedFeature((features) => features.googleSignIn);
  // An API older than passkeys has no passkey endpoints. False until hydrated, so reading the
  // browser's support below never differs between the server and the first client render.
  const passkeyServer = useConfirmedFeature(
    (features) => features.passkey === true,
  );
  const passkeySignIn = passkeyServer && browserSupportsPasskeys();
  // Single sign-on through the operator's identity provider, once the server has named it.
  const oidc = useOidcProvider();
  // Off only once the server says so (`OIDC_ONLY`): an older API, or one still loading, keeps
  // the password form. Passkeys stay either way.
  const passwordSignIn = useFeature(
    (features) => features.passwordSignIn !== false,
  );
  // The shared read-only demo account, only on a server that has said it offers one.
  const demoSignIn = useConfirmedFeature((features) => features.demo === true);
  // The server has answered and has no demo: a `?demo=1` visitor is told so, not left waiting.
  const demoOff = useConfirmedFeature((features) => features.demo !== true);
  const [isNavigating, setIsNavigating] = useState(false);
  // Email first, then the password on its own step (#810, as mobile since #799). Continue only
  // checks the address's format: it never asks the server whether the account exists.
  const [step, setStep] = useState<"email" | "password">("email");
  const form = useForm({
    resolver: zodResolver(createFormSchema(t)),
    defaultValues: { email: "", password: "" },
  });
  const params = useParams();
  const locale = typeof params.locale === "string" ? params.locale : "en";

  const isLoading = form.formState.isSubmitting || isNavigating;

  // Validated where it is used (the browser's origin is only known there); an
  // unsafe value is dropped here rather than carried into MFA or OAuth.
  const getNext = () => getSafeNextPath(nextParam, window.location.origin);

  // A passkey sign-in is a full session, two-factor accounts included (the passkey is both
  // factors), so it goes straight to provisioning: no MFA step.
  const finishPasskeySignIn = async () => {
    setIsNavigating(true);
    const completed = await completeAuthAndRedirect(
      locale,
      {},
      "auth_complete",
      getNext(),
    );
    if (!completed.ok) {
      setIsNavigating(false);
      toast.error(t("toast-login-error"));
    }
  };

  const onPasskeySignIn = async () => {
    try {
      await signInWithPasskey();
    } catch (error) {
      if (!isPasskeyCancelled(error)) toast.error(t("passkeys-sign-in-error"));
      return;
    }
    await finishPasskeySignIn();
  };

  // Conditional UI: the browser offers saved passkeys in the email field's suggestions and
  // the request waits until the user picks one. The passkey button starts a fresh request,
  // which aborts this one; that and any other failure here stay silent.
  useEffect(() => {
    // Autofill offers passkeys from the email field, which OIDC_ONLY hides.
    if (!passkeySignIn || !passwordSignIn) return;
    let active = true;
    void (async () => {
      if (!(await browserSupportsPasskeyAutofill()) || !active) return;
      try {
        await signInWithPasskey({ autoFill: true });
      } catch {
        return;
      }
      if (active) await finishPasskeySignIn();
    })();
    return () => {
      active = false;
    };
    // Started once per mount; `finishPasskeySignIn` reads the current props when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passkeySignIn, passwordSignIn]);

  const onSubmit: SubmitHandler<FormSchema> = async (values, e) => {
    e?.preventDefault();
    form.clearErrors();

    const { data, error: loginError } = await authClient.signIn.email({
      email: values.email,
      password: values.password,
    });

    if (loginError) {
      // better-auth gives this one code to a wrong password, an address with no account and an
      // account without a password, so the message can't tell them apart either.
      toast.error(
        t(
          loginError.code === "INVALID_EMAIL_OR_PASSWORD"
            ? "toast-login-invalid-credentials"
            : "toast-login-error",
        ),
      );
      return;
    }

    // The password was right: the first page after sign-in (after MFA, when it applies)
    // offers once to add a passkey.
    markPasskeyOfferPending();

    // A pending 2FA challenge means the credential session better-auth
    // briefly created was deleted server-side — no full session exists yet.
    // Provisioning must wait until MfaForm completes the challenge.
    if ((data as SignInEmailResult | null)?.twoFactorRedirect) {
      setIsNavigating(true);
      // A full page load, not router.push: the MFA page must start from the cookies the
      // server just changed, not from the client-side session state.
      window.location.assign(withNextParam(`/${locale}/auth/mfa`, getNext()));
      return;
    }

    setIsNavigating(true);
    const completed = await completeAuthAndRedirect(
      locale,
      {},
      "auth_complete",
      getNext(),
    );
    if (!completed.ok) {
      setIsNavigating(false);
      toast.error(t("toast-login-error"));
    }
  };

  const signInWithGoogle = async () => {
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: withNextParam(getCallbackURL(locale), getNext()),
    });
    if (error) {
      toast.error(t("toast-login-error"));
    }
  };

  const passkeyButton = passkeySignIn && (
    <Button
      type="button"
      variant={passwordSignIn ? "ghost" : "secondary"}
      className="w-full font-semibold"
      disabled={isLoading}
      onClick={() => void onPasskeySignIn()}
    >
      {t("passkeys-sign-in")}
    </Button>
  );

  const continueWithEmail = async () => {
    if (await form.trigger("email")) setStep("password");
  };

  const changeEmail = () => {
    form.resetField("password");
    form.clearErrors();
    setStep("email");
    setTimeout(() => form.setFocus("email"));
  };

  const onPasswordStep = passwordSignIn && step === "password";

  // With password sign-in on, single sign-on sits with Google under "Or continue with"; under
  // OIDC_ONLY it is the main action.
  const oidcWithOthers = oidc && passwordSignIn;

  return (
    <div className="mt-10">
      {passwordSignIn ? (
        <Form {...form}>
          <form
            method="post"
            className="space-y-6"
            onSubmit={(event) => {
              if (step === "password") {
                void form.handleSubmit(onSubmit)(event);
                return;
              }
              event.preventDefault();
              void continueWithEmail();
            }}
          >
            {/* On the password step the email stays in the form, out of sight, as the username a
              password manager saves with the password; it also keeps passkey autofill attached. */}
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem
                  className={onPasswordStep ? "sr-only" : undefined}
                  aria-hidden={onPasswordStep || undefined}
                >
                  <FormLabel>{t("email")}</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder={t("email")}
                      required
                      // `webauthn` lets the browser offer saved passkeys here.
                      autoComplete="username webauthn"
                      autoFocus
                      className="bg-card"
                      readOnly={onPasswordStep}
                      tabIndex={onPasswordStep ? -1 : undefined}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {onPasswordStep ? (
              <>
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      {/* The password field's description, so a screen reader reads which account
                        the password is for when focus lands on it. */}
                      <FormDescription className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 leading-6">
                        <span>{form.getValues("email")}</span>
                        <button
                          type="button"
                          className="text-primary underline underline-offset-2 hover:decoration-2"
                          onClick={changeEmail}
                        >
                          {t("sign-in-steps.change-email")}
                        </button>
                      </FormDescription>
                      <FormLabel>{t("password")}</FormLabel>
                      <FormControl>
                        <PasswordInput
                          placeholder={t("password")}
                          required
                          autoFocus
                          autoComplete="current-password"
                          wrapperClassName="bg-card"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {/* Was muted grey with an underline that only appeared on hover, so
                  at rest the one route back into a locked-out account looked
                  quieter than body text — and on touch, where there is no hover,
                  it never announced itself as a link at all. */}
                <div className="flex items-center justify-end">
                  <Link
                    href="/auth/forgot"
                    className="text-primary text-sm underline underline-offset-2 hover:decoration-2"
                  >
                    {t("forgot-pw")}
                  </Link>
                </div>
                <Button
                  type="submit"
                  className="w-full font-semibold"
                  loading={isLoading}
                  disabled={isLoading}
                >
                  {t("log-in")}
                </Button>
              </>
            ) : (
              <>
                <Button type="submit" className="w-full font-semibold">
                  {t("sign-in-steps.continue")}
                </Button>
                {passkeyButton}
              </>
            )}
          </form>
        </Form>
      ) : (
        <div className="space-y-6">
          {oidc && (
            <>
              <p className="text-muted-foreground text-sm leading-6">
                {t("sso-only-notice", { provider: oidc.name })}
              </p>
              <OidcSignInButton
                primary
                disabled={isLoading}
                locale={locale}
                name={oidc.name}
                nextParam={nextParam}
              />
            </>
          )}
          {passkeyButton}
        </div>
      )}

      {!onPasswordStep && (googleSignIn || oidcWithOthers) && (
        <div className="mt-10">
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
                disabled={isLoading}
                locale={locale}
                name={oidc.name}
                nextParam={nextParam}
              />
            )}
            {googleSignIn && (
              <Button
                variant="secondary"
                className="flex w-full items-center justify-center gap-3"
                onClick={signInWithGoogle}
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

      {demoSignIn ? (
        <DemoSignInButton
          hidden={onPasswordStep}
          autoStart={autoStartDemo}
          disabled={isLoading}
          locale={locale}
          nextParam={nextParam}
        />
      ) : (
        autoStartDemo &&
        demoOff && (
          <p role="alert" className="text-destructive-text mt-10 text-sm">
            {t("demo.sign-in-unavailable")}
          </p>
        )
      )}
    </div>
  );
}
