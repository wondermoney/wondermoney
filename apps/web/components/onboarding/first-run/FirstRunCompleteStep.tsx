"use client";

import { Check, Minus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { RulePresetOffer } from "@/components/rules/RulePresetOffer";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { createdAccountHref } from "@/lib/account/offline-account-success";
import useCompleteVersionedOnboarding from "@/lib/api/user/useCompleteVersionedOnboarding";
import { useUser } from "@/lib/auth/user-context";
import {
  getFirstRunState,
  markFirstRunCompleted,
} from "@/lib/onboarding/firstRunOnboarding";
import { useSampleMoney } from "@/lib/preview/useSampleMoney";
import { cn } from "@/lib/utils";

import { EXAMPLE_FIGURES } from "./exampleFigures";
import { useFirstRunOnboardingFooter } from "./FirstRunOnboardingRouteShell";
import { FirstRunCentered } from "./FirstRunStepScaffold";
import { useRecordFirstRunCompletion } from "./useRecordFirstRunCompletion";

/**
 * Where "Connect an account instead" goes once first run is done: the accounts page with its
 * add-account dialog open, which knows the server's bank providers. Onboarding's own account
 * step is no way back, since a completed first run leaves onboarding for the dashboard.
 */
const CONNECT_INSTEAD_HREF = "/accounts?add=true";

export default function FirstRunCompleteStep() {
  const t = useTranslations("onboarding.firstRun");
  const formatSample = useSampleMoney();
  const example = (value: number) =>
    t("preview.exampleValue", {
      value: formatSample(value, { maximumFractionDigits: 0 }),
    });
  const user = useUser();
  const setFooter = useFirstRunOnboardingFooter();
  const state = getFirstRunState(user?.id);
  const markedRef = useRef(false);
  const recordCompletion = useRecordFirstRunCompletion();

  useEffect(() => {
    setFooter(<FirstRunCompleteFooter />);

    return () => setFooter(null);
  }, [setFooter]);

  // Reaching the celebration screen means onboarding is done. Mark it complete
  // on mount (idempotent) so the flag can't be lost if the user closes the tab
  // or navigates away without pressing the final CTA — otherwise an
  // account-less (skipped) user would be redirected back into the wizard on the
  // next hard load, forever. This is also where the completion is counted:
  // most people never press the CTA.
  //
  // Also report completion to the server (versioned onboarding contract) so
  // `appuser.onboardingCompletedAt` gets persisted — the local flag alone is
  // not reflected server-side. Best-effort: never blocks or gates the
  // local-first flow.
  useEffect(() => {
    if (markedRef.current) return;
    if (!user?.id) return;
    markedRef.current = true;
    recordCompletion(user.id);
  }, [recordCompletion, user?.id]);

  // `skipped` rows say so with a dash, not the success tick: a step the user
  // passed over is not a step that went well.
  const rows: { label: string; detail?: string; skipped?: boolean }[] = [];

  if (state.selectedGoals.length) {
    for (const goal of state.selectedGoals) {
      rows.push({
        label: t("completion.summary.goalsSelected"),
        detail: t(`goals.options.${goal}`),
      });
    }
  } else {
    rows.push({ label: t("completion.summary.goalsSkipped"), skipped: true });
  }

  if (state.accountStep === "connected") {
    rows.push({
      label: t("completion.summary.accountConnected"),
      detail: example(EXAMPLE_FIGURES.accountsTotal),
    });
    rows.push({
      label: t("completion.summary.netWorthTracked"),
      detail: example(EXAMPLE_FIGURES.netWorth),
    });
  } else if (state.accountStep === "manual_added") {
    rows.push({ label: t("completion.summary.accountManual") });
  } else {
    rows.push({
      label: t("completion.summary.accountSkipped"),
      skipped: true,
    });
  }

  return (
    <FirstRunCentered>
      <div className="flex flex-col items-center text-center">
        <span className="bg-primary text-primary-foreground flex size-10 items-center justify-center rounded-md">
          <Check className="size-5" strokeWidth={2.5} />
        </span>
        <h1 className="text-foreground mt-5 text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
          {t("completion.celebrationHeadline")}
        </h1>
        <p className="text-muted-foreground mt-3 max-w-md text-base leading-7">
          {state.accountStep === "skipped"
            ? t("completion.skippedCelebrationDescription")
            : t("completion.connectedCelebrationDescription")}
        </p>

        <ul className="mt-6 w-full space-y-1.5 text-left">
          {rows.map((row, i) => (
            <li
              key={`${row.label}-${i}`}
              className="border-border bg-card flex min-h-11 items-center gap-3 rounded-md border px-3 py-2"
            >
              {/* Quiet register (DESIGN.md § 5): `-text` ink on the card
                  surface, no tint. The tint this replaced was a raw ramp that
                  did not follow the theme and measured 1.15:1 against the card
                  — invisible as a chip, while dragging the tick it held down to
                  3.05:1 in light mode. Bare `text-success-text` measures
                  5.33:1 light and 8.95:1 dark, and is how the app already draws
                  a success glyph in components/ui/sonner-options.tsx. */}
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center",
                  row.skipped ? "text-muted-foreground" : "text-success-text",
                )}
              >
                {row.skipped ? (
                  <Minus className="size-3" strokeWidth={3} />
                ) : (
                  <Check className="size-3" strokeWidth={3} />
                )}
              </span>
              <span className="text-foreground flex-1 text-sm font-medium">
                {row.label}
              </span>
              {row.detail ? (
                <span className="text-muted-foreground truncate text-sm">
                  {row.detail}
                </span>
              ) : null}
            </li>
          ))}
        </ul>

        {/* Offered, never installed: only the preview's confirm adds rules. */}
        <RulePresetOffer className="mt-6 w-full text-left" />
      </div>
    </FirstRunCentered>
  );
}

function FirstRunCompleteFooter() {
  const t = useTranslations("onboarding.firstRun");
  const router = useRouter();
  const user = useUser();
  const state = getFirstRunState(user?.id);
  const completeVersionedOnboarding = useCompleteVersionedOnboarding();

  // An account added by hand has no transactions yet: its page offers the first ones.
  const manualAccountKey =
    state.accountStep === "manual_added" ? state.manualAccountKey : undefined;

  // Leaving the screen. The mount effect above already saved and counted the completion; saving
  // again covers a local flag lost meanwhile, and the server call is idempotent.
  const leaveTo = (href: string) => {
    markFirstRunCompleted(user?.id);
    completeVersionedOnboarding.mutate();
    router.replace(href);
  };

  const buttonClass =
    "min-h-11 transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100";

  return (
    <div className="flex items-center gap-2">
      {state.accountStep === "skipped" ? (
        <Button
          type="button"
          variant="outline"
          className={buttonClass}
          onClick={() => leaveTo(CONNECT_INSTEAD_HREF)}
        >
          {t("completion.connectInstead")}
        </Button>
      ) : null}
      <Button
        type="button"
        variant={manualAccountKey ? "outline" : "default"}
        className={buttonClass}
        onClick={() => leaveTo("/")}
      >
        {t("completion.cta")}
      </Button>
      {manualAccountKey ? (
        <Button
          type="button"
          className={buttonClass}
          onClick={() =>
            leaveTo(createdAccountHref({ accountKey: manualAccountKey }))
          }
        >
          {t("completion.addTransactions")}
        </Button>
      ) : null}
    </div>
  );
}
