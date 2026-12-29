"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useRouter } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import useAccounts from "@/lib/api/account/useAccounts";
import useHousehold from "@/lib/api/household/useHousehold";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import { useUser } from "@/lib/auth/user-context";
import { clearCalculatorHandoffCookie } from "@/lib/calculator-handoff/client";
import { findMe } from "@/lib/household/permissions";
import { keepOpenedLinkPage } from "@/lib/onboarding/opened-link";

interface ReviewResult {
  destination: string;
  outcome: "budget" | "goal" | "discarded";
}

/** Stay on the review route until the next step is chosen, before the first-run redirect. */
export function useCalculatorHandoffReview() {
  const [result, setResult] = useState<ReviewResult | null>(null);
  useTrackNudgeShown("calculator_review", true);

  async function finish(outcome: ReviewResult["outcome"], destination: string) {
    await clearCalculatorHandoffCookie();
    track("in_app_nudge_interacted", {
      action: outcome === "discarded" ? "dismissed" : "clicked",
      nudge: "calculator_review",
    });
    setResult({ destination, outcome });
  }

  return { finish, result };
}

export function CalculatorAccountBridge({
  destination,
  outcome,
}: ReviewResult) {
  const t = useTranslations();
  const router = useRouter();
  const user = useUser();
  const heading = useRef<HTMLHeadingElement>(null);
  const accounts = useAccounts();
  const empty = accounts.isSuccess && accounts.data.accounts.length === 0;
  const household = useHousehold({ enabled: empty });
  const role = household.isSuccess
    ? findMe(household.data, user?.email)?.role
    : undefined;
  const bankAvailable = useConfirmedFeature((features) => features.bankSync);
  const importAvailable = useConfirmedFeature(
    (features) => features.fileStorage,
  );
  const visible = empty && !!role && role !== "viewer";
  const waiting = accounts.isPending || (empty && household.isPending);

  useTrackNudgeShown("calculator_bridge", visible);
  useEffect(() => {
    if (visible) heading.current?.focus();
  }, [visible]);

  useEffect(() => {
    if (!visible && !waiting) router.replace(destination);
  }, [destination, router, visible, waiting]);

  if (!visible) return <p role="status">{t("loading")}</p>;

  type Method = "connect" | "import" | "manual";
  const methods: Method[] = [];
  if (bankAvailable) methods.push("connect");
  if (importAvailable) methods.push("import");
  if (methods.length < 2) methods.push("manual");

  function start(method: Method) {
    track("in_app_nudge_interacted", {
      action: "clicked",
      nudge: "calculator_bridge",
    });
    router.replace(`/?start=${method}`);
  }

  function dismiss() {
    track("in_app_nudge_interacted", {
      action: "dismissed",
      nudge: "calculator_bridge",
    });
    // Let them see the saved plan before first run, without marking onboarding complete.
    if (user) keepOpenedLinkPage(user.id, destination);
    router.replace(destination);
  }

  return (
    <PageShell>
      <PageHeader title={t("homeOverview.noAccounts.title")} />
      <Card className="max-w-2xl">
        <CardContent className="space-y-4 p-6">
          <div className="space-y-2">
            <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">
              {t(`calculatorHandoff.bridge.${outcome}`)}
            </h2>
            <p className="text-muted-foreground text-sm leading-6">
              {t("calculatorHandoff.bridge.description")}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {methods.map((method, index) => (
              <Button
                key={method}
                className="min-h-11"
                variant={index === 0 ? "default" : "secondary"}
                onClick={() => start(method)}
              >
                {t(`homeOverview.noAccounts.${method}`)}
              </Button>
            ))}
            <Button className="min-h-11" variant="ghost" onClick={dismiss}>
              {t("calculatorHandoff.bridge.later")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </PageShell>
  );
}
