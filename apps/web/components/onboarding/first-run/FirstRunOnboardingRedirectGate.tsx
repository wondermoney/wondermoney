"use client";

import { normalizeOnboardingGoals } from "@wondermoney/shared/onboarding-goals";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

import { BANK_KEY_STEP_PARAM } from "@/components/settings/BankProvider/enable-banking-setup-steps";
import { usePathname, useRouter } from "@/i18n/navigation";
import { ENABLE_BANKING_CONNECTION_PARAM } from "@/lib/account/bank-account-sync-return-marker";
import useAccounts from "@/lib/api/account/useAccounts";
import { useOnboardingBootstrap } from "@/lib/api/user/useCompleteVersionedOnboarding";
import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { useUser } from "@/lib/auth/user-context";
import {
  getFirstRunState,
  getFirstRunStepRoute,
  markFirstRunCompleted,
  patchFirstRunState,
  shouldShowFirstRunOnboarding,
} from "@/lib/onboarding/firstRunOnboarding";
import {
  forgetOpenedLinkPage,
  isOpenedLinkPage,
  keepOpenedLinkPage,
} from "@/lib/onboarding/opened-link";
import { claimSignupGoal } from "@/lib/onboarding/signup-goal";

const FIRST_RUN_PATH = getFirstRunStepRoute("welcome");

// What a link from an email or the mobile app opens on Home: one of the ways to add a first account
// (`NoAccountsCard`), or a step of the bank key setup (`BankKeyWaitingCard`).
const OPENS_SOMETHING_PARAMS = ["start", BANK_KEY_STEP_PARAM];

function isOnboardingPath(pathname: string) {
  return pathname.includes("/onboarding/") || pathname.endsWith("/onboarding");
}

function isAllowedHandoffPath(pathname: string, activeHandoff?: string) {
  if (activeHandoff === "account") return pathname.includes("/accounts");
  if (activeHandoff === "budget") return pathname.includes("/budgets/wizard");
  if (activeHandoff === "portfolio") return pathname.includes("/portfolio");
  return false;
}

// The review screens of a calculator handoff from the website: a visitor who signed up from a
// calculator lands there with their figures waiting, before any onboarding.
function isCalculatorHandoffPath(pathname: string) {
  return (
    pathname.endsWith("/budgets/from-calculator") ||
    pathname.endsWith("/goals/from-calculator")
  );
}

export default function FirstRunOnboardingRedirectGate({
  children,
}: {
  children: ReactNode;
}) {
  const user = useUser();
  const pathname = usePathname();
  const router = useRouter();
  const { data: accountsData, isFetched } = useAccounts();

  // `localStorage` cannot decide this. It is empty on a new browser, a second
  // device, a private window and after clearing site data, so
  // `shouldShowFirstRunOnboarding` returns true for people who finished months
  // ago. Checking whether the user has any accounts doesn't help either while
  // that query is unresolved: on first mount `isFetched` is false, and once
  // the redirect lands on an onboarding route the `isOnboardingPath` bail-out
  // means it never recovers, even after the accounts arrive.
  //
  // The server knows the answer (`completed` / `required` from
  // `GET /v1/user/me/onboarding`), so it is the authority, `localStorage` is
  // only a fast path to avoid a flash, and no redirect fires off an
  // unresolved query.
  const needsFirstRunLocally = Boolean(
    user?.id && shouldShowFirstRunOnboarding(user.id),
  );
  const { data: bootstrap, isSuccess: bootstrapResolved } =
    useOnboardingBootstrap(needsFirstRunLocally);
  const { data: preferences, isPending: waitingForGoal } = useUserPreferences({
    enabled: needsFirstRunLocally,
  });

  // Someone who has not done the first run follows such a link to do that one thing, so the page
  // stays, until they move on to another. Read before the page's own effects (a layout effect runs
  // first): the card that opens it takes the parameter out of the address.
  const openedForOneThing = useRef(false);
  useLayoutEffect(() => {
    const params = new URLSearchParams(window.location.search);
    openedForOneThing.current = OPENS_SOMETHING_PARAMS.some((param) =>
      params.has(param),
    );
  }, [pathname]);
  const userId = user?.id;
  // Claim the answer before OnboardingGoalsUpload's passive effect. The signup
  // callback has bound it to this new user, including after a provider redirect.
  useLayoutEffect(() => {
    if (userId) claimSignupGoal(userId);
  }, [userId]);

  // The same after a reload, or signing in again, which come back without the parameter.
  useLayoutEffect(() => {
    if (!userId) return;
    if (openedForOneThing.current) keepOpenedLinkPage(userId, pathname);
    else if (isOpenedLinkPage(userId, pathname))
      openedForOneThing.current = true;
    else forgetOpenedLinkPage(userId);
  }, [pathname, userId]);

  useEffect(() => {
    if (!user?.id) return;

    // Back from the bank on Settings: `BankConnectionReturn` is about to send
    // the user to where they started. A connection made mid-onboarding has
    // already created accounts, which would otherwise mark the first run
    // complete before the user reaches its sync step.
    if (
      new URLSearchParams(window.location.search).has(
        ENABLE_BANKING_CONNECTION_PARAM,
      )
    ) {
      return;
    }

    // localStorage says onboarding is done — nothing to guard, and no request.
    if (!needsFirstRunLocally) return;

    // Server says it is done: reconcile the local flag and stay put. This is
    // the case the old gate got wrong on every fresh client.
    if (bootstrapResolved && bootstrap?.onboarding.completed) {
      markFirstRunCompleted(user.id);
      return;
    }

    // Having accounts also implies a finished first run, and answers sooner
    // than the bootstrap on a warm cache.
    if (
      isFetched &&
      accountsData?.accounts &&
      accountsData.accounts.length > 0
    ) {
      markFirstRunCompleted(user.id);
      return;
    }

    // Nothing authoritative has come back yet. Waiting costs a beat; guessing
    // costs the user the whole wizard, so wait.
    if (!bootstrapResolved) return;

    if (pathname === FIRST_RUN_PATH || pathname.endsWith(FIRST_RUN_PATH))
      return;
    if (isOnboardingPath(pathname)) return;
    if (isCalculatorHandoffPath(pathname)) return;
    if (openedForOneThing.current) return;

    const { activeHandoff, fromSignup, status } = getFirstRunState(user.id);
    if (isAllowedHandoffPath(pathname, activeHandoff)) return;

    // On a second device the account can already hold the answer, even though
    // this browser hasn't seen the welcome screens. Keep any local run intact.
    const resume = !fromSignup && status === "not_started";
    if (resume && waitingForGoal) return;
    const selectedGoals = normalizeOnboardingGoals(
      preferences?.onboardingGoals,
    );
    const resumeGoal = resume && selectedGoals.length > 0;
    if (resumeGoal) {
      patchFirstRunState(
        { selectedGoals, fromSignup: true, currentStep: "account" },
        user.id,
      );
    }
    router.replace(
      fromSignup || resumeGoal
        ? getFirstRunStepRoute("account")
        : FIRST_RUN_PATH,
    );
  }, [
    accountsData,
    bootstrap,
    bootstrapResolved,
    isFetched,
    needsFirstRunLocally,
    pathname,
    preferences,
    router,
    user,
    waitingForGoal,
  ]);

  return children;
}
