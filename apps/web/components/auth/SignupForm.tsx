"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { OnboardingGoal } from "@wondermoney/shared/onboarding-goals";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useGoogleReCaptcha } from "react-google-recaptcha-v3";
import { type SubmitHandler, useForm } from "react-hook-form";
import { toast } from "sonner";

import { getConsentedSignupVisitorId } from "@/lib/analytics/signup-visitor";
import {
  useConfirmedFeature,
  useFeature,
  useOidcProvider,
} from "@/lib/api/instance/useInstance";
import { resolveAuthLocale } from "@/lib/auth/auth-error-redirect";
import { buildLocalizedLoginPath } from "@/lib/auth/auth-error-redirect";
import { authClient } from "@/lib/auth/client";
import { completeAuthAndRedirect } from "@/lib/auth/complete-auth";
import {
  checkRecaptcha,
  type ExecuteRecaptcha,
  readRecaptchaPageState,
  type RecaptchaCheckResult,
  type RecaptchaFailure,
  recaptchaFailureKind,
  recaptchaFailureReport,
  signupRequestToken,
} from "@/lib/auth/recaptcha";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import {
  getSignupCallbackErrorKey,
  getSignupProviderErrorKey,
  getSignupProviderRecaptchaFailure,
} from "@/lib/auth/signup-error";
import { rememberSignupGoal } from "@/lib/onboarding/signup-goal";
import { rememberAiSignup } from "@/lib/reports/mcp-discovery";
import {
  captureSignupFunnelEvent,
  consentedLandingVisitorId,
  FROM_DEMO_PARAM,
  getConsentedLandingSource,
  getConsentedReferrerClass,
  getSignupFailureCategory,
  isConsentedDemoSignup,
  LANDING_SOURCE_PARAM,
  LANDING_VISITOR_PARAM,
  readLandingVisitorId,
  REFERRER_CLASS_PARAM,
  SIGNUP_FUNNEL_EVENTS,
  SIGNUP_VISITOR_PARAM,
  withoutLandingVisitorId,
} from "@/lib/utils/analytics";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";
import {
  getCallbackURL,
  getEmailVerificationCallbackURL,
} from "@/lib/utils/url";
import { useHydrated } from "@/lib/utils/useHydrated";

import { useRecaptchaReload } from "./ReCaptchaProvider";
import {
  canBypassRecaptchaClientFailure,
  CAPTCHA_RESPONSE_HEADER,
  createSignupFormSchema,
  deriveNameFromEmail,
  INVITE_TOKEN_HEADER,
  isRecaptchaConfigured,
  RECAPTCHA_SCRIPT_WAIT_MS,
  type SignupFormSchema,
} from "./signup-form-contract";
import { SignupFormView } from "./SignupFormView";
import type { SignupIntro } from "./SignupRegistration";

interface SignupFormProps {
  /** Only the public signup route starts with the welcome and goals. */
  journey?: SignupIntro;
  /** Household invite: rides through signup so the API links the new user into the owner's tenant. */
  inviteToken?: string;
  /** When set, the email is fixed to the invited address and the field is locked. */
  lockedEmail?: string;
  /** The submit button's label, when it is not the usual "Join now". */
  submitLabel?: string;
}

export default function SignupForm({
  journey,
  inviteToken,
  lockedEmail,
  submitLabel,
}: SignupFormProps) {
  const t = useTranslations();
  const [goal, setGoal] = useState<OnboardingGoal | null>(null);
  const form = useForm<SignupFormSchema>({
    resolver: zodResolver(createSignupFormSchema(t)),
    defaultValues: {
      email: lockedEmail || "",
      inviteToken: inviteToken || undefined,
      password: "",
    },
  });
  const params = useParams();
  const locale = resolveAuthLocale(
    typeof params.locale === "string" ? params.locale : "en",
  );
  const { executeRecaptcha } = useGoogleReCaptcha();
  const hydrated = useHydrated();
  // Without Google credentials on the API the sign-in call fails with PROVIDER_NOT_FOUND.
  const googleSignIn = useConfirmedFeature((features) => features.googleSignIn);
  const oidc = useOidcProvider();
  // Off only once the server says so (`OIDC_ONLY`).
  const passwordSignIn = useFeature(
    (features) => features.passwordSignIn !== false,
  );

  const searchParams = useSearchParams();
  const fromDemo = isConsentedDemoSignup(searchParams);

  useEffect(() => {
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started, {
      ...(fromDemo ? { from_demo: true } : {}),
      locale,
      method: "email",
    });
  }, [fromDemo, locale]);

  const nextParam = searchParams.get("next");
  const getNext = () => getSafeNextPath(nextParam, window.location.origin);
  // The website visitor's PostHog id is kept here and taken out of the address bar, so the
  // signup link cannot be copied or bookmarked with it (`lib/analytics/landing-source.ts`).
  const [landingVisitorId] = useState(() => readLandingVisitorId(searchParams));
  useEffect(() => {
    const address = withoutLandingVisitorId(window.location.href);
    // Next's own state, not `null`: this runs before Next patches `replaceState` to keep it, and
    // without it the browser's Back does not return to this page.
    if (address) window.history.replaceState(window.history.state, "", address);
  }, []);
  const forceRecaptchaFailure = searchParams.get("testRecaptcha") === "fail";

  // The script may still be loading when the form is sent: the check waits for it a little.
  const executeRef = useRef<ExecuteRecaptcha | undefined>(executeRecaptcha);
  useEffect(() => {
    executeRef.current = executeRecaptcha;
  }, [executeRecaptcha]);
  const reloadRecaptcha = useRecaptchaReload();
  const [recaptchaFailure, setRecaptchaFailure] =
    useState<RecaptchaFailure | null>(null);

  const verifyRecaptcha = useCallback(
    (): Promise<RecaptchaCheckResult> =>
      checkRecaptcha({
        canBypassClientFailure: canBypassRecaptchaClientFailure(),
        configured: isRecaptchaConfigured(),
        forceFailure: forceRecaptchaFailure,
        waitForExecute: () =>
          waitForExecute(executeRef, RECAPTCHA_SCRIPT_WAIT_MS),
      }),
    [forceRecaptchaFailure],
  );

  /** Report a failed reCAPTCHA check, and show it in the form, with a retry, until the next attempt. */
  const failRecaptcha = (failure: RecaptchaFailure) => {
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitFailed, {
      failure_category: getSignupFailureCategory("recaptcha"),
      locale,
      method: "email",
    });
    if (SENTRY_CLIENT_ENABLED) {
      const report = recaptchaFailureReport(failure, readRecaptchaPageState());
      void import("@/lib/utils/sentry-client")
        .then(({ captureClientMessage }) => {
          captureClientMessage(
            "reCAPTCHA verification failed on signup",
            report,
          );
        })
        .catch(() => {});
    }
    setRecaptchaFailure(failure);
  };

  const onSubmit: SubmitHandler<SignupFormSchema> = async (values, e) => {
    e?.preventDefault();
    form.clearErrors();
    // After a script that never loaded, any new attempt (Try again or Join now) fetches it again;
    // the check then waits for it. The reload does nothing while a script is still on its way.
    if (recaptchaFailure?.stage === "client_script") reloadRecaptcha();
    setRecaptchaFailure(null);
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, {
      locale,
      method: "email",
    });

    const recaptchaResult = await verifyRecaptcha();
    if (!recaptchaResult.ok) {
      failRecaptcha(recaptchaResult.failure);
      return;
    }

    // New signups never have 2FA enabled yet, so signUp.email establishes a
    // full session immediately (unlike signIn.email, which can pause on a
    // twoFactorRedirect) — provisioning can run right away.
    // From an invite, the token goes along too: on a server that signs up only
    // invited people (SIGNUP_MODE=invite), the invite itself is what admits the
    // account, not the address typed.
    // The check above spent its token; the API gets a fresh one (none without a site key).
    const captchaToken = isRecaptchaConfigured()
      ? await signupRequestToken(executeRef.current)
      : null;
    const headers: Record<string, string> = {
      ...(values.inviteToken
        ? { [INVITE_TOKEN_HEADER]: values.inviteToken }
        : {}),
      ...(captchaToken ? { [CAPTCHA_RESPONSE_HEADER]: captchaToken } : {}),
    };
    const next = getNext();
    const verificationCallback = next
      ? new URL(
          withNextParam(buildLocalizedLoginPath(locale), next),
          window.location.origin,
        ).toString()
      : getEmailVerificationCallbackURL(locale);
    const { data, error } = await authClient.signUp.email({
      email: values.email,
      password: values.password,
      name: deriveNameFromEmail(values.email),
      callbackURL: verificationCallback,
      ...(Object.keys(headers).length > 0 ? { fetchOptions: { headers } } : {}),
    });

    // The API checks the request's own token too; its refusal is the same news as the form's
    // check, so it is shown the same way, in place, with Try again.
    const apiRecaptchaFailure = getSignupProviderRecaptchaFailure(error);
    if (apiRecaptchaFailure) {
      failRecaptcha(apiRecaptchaFailure);
      return;
    }
    if (error || !data?.user) {
      captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitFailed, {
        failure_category: getSignupFailureCategory(error ?? "missing_user"),
        locale,
        method: "email",
      });
      toast.error(t(getSignupProviderErrorKey(error)));
      return;
    }

    const referrerClass = getConsentedReferrerClass(searchParams);
    rememberAiSignup(referrerClass === "ai_assistant");
    const completed = await completeAuthAndRedirect(
      locale,
      {
        ...(isConsentedDemoSignup(searchParams) ? { fromDemo: true } : {}),
        inviteToken: values.inviteToken || undefined,
        landingSource: getConsentedLandingSource(searchParams),
        landingVisitorId: consentedLandingVisitorId(landingVisitorId),
        locale,
        referrerClass,
        signupVisitorId: getConsentedSignupVisitorId(),
      },
      "signup_form",
      next,
      { accountId: data.user.id, ...(goal ? { signupGoal: goal } : {}) },
    );

    if (!completed.ok) {
      captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitFailed, {
        failure_category: getSignupFailureCategory("app_callback"),
        locale,
        method: "email",
      });
      toast.error(
        t(
          getSignupCallbackErrorKey(completed.error, {
            hasInvite: Boolean(values.inviteToken),
          }),
        ),
      );
    }
  };

  const retryAfterRecaptchaFailure = () => {
    void form.handleSubmit(onSubmit)();
  };

  /**
   * Records the step and puts the signup's analytics on a Google or single sign-on callback URL,
   * which `/auth/complete` hands to the API: the landing source, referrer class and website
   * visitor id, and the signup page's own PostHog id. Each only with the app's analytics consent.
   */
  const startProviderSignup = (method: "google" | "oidc", callbackURL: URL) => {
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, {
      locale,
      method,
    });
    if (goal) rememberSignupGoal(goal, { callbackURL });
    const landingSource = getConsentedLandingSource(searchParams);
    if (landingSource) {
      callbackURL.searchParams.set(LANDING_SOURCE_PARAM, landingSource);
    }
    const referrerClass = getConsentedReferrerClass(searchParams);
    rememberAiSignup(referrerClass === "ai_assistant");
    if (referrerClass) {
      callbackURL.searchParams.set(REFERRER_CLASS_PARAM, referrerClass);
    }
    const visitorId = consentedLandingVisitorId(landingVisitorId);
    if (visitorId) {
      callbackURL.searchParams.set(LANDING_VISITOR_PARAM, visitorId);
    }
    const signupVisitorId = getConsentedSignupVisitorId();
    if (signupVisitorId) {
      callbackURL.searchParams.set(SIGNUP_VISITOR_PARAM, signupVisitorId);
    }
    if (isConsentedDemoSignup(searchParams)) {
      callbackURL.searchParams.set(FROM_DEMO_PARAM, "1");
    }
  };

  const signUpWithGoogle = async () => {
    const callbackURL = new URL(
      withNextParam(getCallbackURL(locale), getNext()),
    );
    startProviderSignup("google", callbackURL);
    try {
      const { error } = await authClient.signIn.social({
        provider: "google",
        callbackURL: callbackURL.toString(),
      });
      if (!error) return;
    } catch {
      // Better Auth rejects when the request fails before it receives a response.
    }
    toast.error(t("toast-signup-error"));
  };

  return (
    <SignupFormView
      form={form}
      journey={journey ? { ...journey, goal, onGoal: setGoal } : undefined}
      nextParam={nextParam}
      hideGoogle={Boolean(inviteToken) || !googleSignIn}
      hydrated={hydrated}
      inviteToken={inviteToken}
      locale={locale}
      lockedEmail={lockedEmail}
      oidc={oidc}
      onGoogleSignup={signUpWithGoogle}
      onOidcSignup={(callbackURL) => startProviderSignup("oidc", callbackURL)}
      onRecaptchaRetry={retryAfterRecaptchaFailure}
      onSubmit={onSubmit}
      passwordSignIn={passwordSignIn}
      recaptchaFailure={
        recaptchaFailure ? recaptchaFailureKind(recaptchaFailure) : null
      }
      submitLabel={submitLabel}
    />
  );
}

/** The execute function once the script has loaded, polling until `waitMs` has passed. */
async function waitForExecute(
  executeRef: { current: ExecuteRecaptcha | undefined },
  waitMs: number,
): Promise<ExecuteRecaptcha | undefined> {
  const deadline = Date.now() + waitMs;
  while (!executeRef.current && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return executeRef.current;
}
