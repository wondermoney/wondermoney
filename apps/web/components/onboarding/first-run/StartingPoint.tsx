"use client";

import {
  type FirstAction,
  firstAction,
  type OnboardingGoal,
} from "@wondermoney/shared/onboarding-goals";
import {
  ChartLine,
  ChartPie,
  CreditCard,
  FileText,
  Landmark,
  Link2,
  Pencil,
  ShieldCheck,
  Target,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { NoAccountOptionList } from "@/components/activation/NoAccountOptions";
import { SecurityDetails } from "@/components/auth/SecurityDetails";
import {
  SignupJourneyFooter,
  SignupJourneyHeading,
} from "@/components/auth/SignupJourney";
import { ExampleDataOption } from "@/components/example/ExampleDataOption";
import { Button } from "@/components/ui/button";

import FirstRunIconTile from "./FirstRunIconTile";

export const actionIcons = {
  connect: Landmark,
  manual: Pencil,
  import: FileText,
  card: CreditCard,
  portfolio: ChartLine,
  budget: ChartPie,
  goal: Target,
};

interface Props {
  goal: OnboardingGoal;
  actions: FirstAction[];
  start: (action: FirstAction) => void;
  needsKey: boolean;
  simplefinOnly: boolean;
  onRestore: () => void;
  simplefin?: () => void;
  hasAccount?: boolean;
}

/** One suggested next action, or the available choices when the person deferred their goal. */
export default function StartingPoint({
  goal,
  actions,
  start,
  needsKey,
  onRestore,
  simplefin,
  simplefinOnly,
  hasAccount,
}: Props) {
  const t = useTranslations("onboarding.firstAction");
  const common = useTranslations();
  const action = firstAction([goal], actions);
  const topic = action ?? "choose";
  const title = t(`${topic}.title`);
  const description =
    hasAccount && action === "import"
      ? t("import.ready")
      : t(`${topic}.description`);
  const bank = action === "connect";
  const label =
    action &&
    (bank && simplefinOnly
      ? common("simplefin.connect")
      : bank && needsKey
        ? t("connect.setupCta")
        : hasAccount && action === "import"
          ? common("homeOverview.noAccounts.import")
          : t(`${action}.cta`));

  return (
    <>
      <SignupJourneyHeading title={title} description={description} />
      {action ? (
        <>
          {bank && !simplefinOnly && <BankSteps needsKey={needsKey} />}
          {!bank && (
            <div className="bg-card mt-6 flex items-start gap-3 rounded-lg border p-4">
              <FirstRunIconTile
                size="sm"
                tone="violet"
                icon={actionIcons[action]}
              />
              <p className="text-sm leading-relaxed">{t(`${action}.hint`)}</p>
            </div>
          )}
          <SignupJourneyFooter>
            <Button
              data-testid={`first-action-${action}`}
              className="h-auto min-h-11 whitespace-normal lg:order-last"
              onClick={() => start(action)}
            >
              {label}
            </Button>
            {bank ? (
              <>
                {simplefin && (
                  <Button
                    variant="outline"
                    className="min-h-11"
                    onClick={simplefin}
                  >
                    {common("simplefin.connect")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  className="min-h-11"
                  onClick={() => start("manual")}
                >
                  {t("manual.title")}
                </Button>
              </>
            ) : null}
          </SignupJourneyFooter>
        </>
      ) : (
        <>
          <div className="mt-6">
            <StartingPoints actions={actions} start={start} />
          </div>
          <ExampleDataOption source="first_run" />
          <SignupJourneyFooter>
            <Button variant="link" onClick={onRestore}>
              {common("onboarding.firstRun.restore.cta")}
            </Button>
          </SignupJourneyFooter>
        </>
      )}
    </>
  );
}

export function StartingPoints({
  actions,
  start,
}: Pick<Props, "actions" | "start">) {
  const t = useTranslations("onboarding.firstAction");
  return (
    <NoAccountOptionList
      className="bg-card"
      options={actions.map((key) => ({
        key,
        icon: actionIcons[key],
        label: t(`${key}.title`),
        onSelect: () => start(key),
      }))}
    />
  );
}

function BankSteps({ needsKey }: { needsKey: boolean }) {
  const t = useTranslations("onboarding.firstAction.connect");
  return (
    <>
      <div className="bg-primary/5 mt-6 rounded-xl p-4 pb-2 text-sm">
        <h2 className="flex items-center gap-2 font-semibold">
          <ShieldCheck className="text-primary size-4" aria-hidden />
          {t("readOnly")}
        </h2>
        <p className="mt-2 leading-relaxed">{t("consent")}</p>
        <SecurityDetails className="[&>svg:first-child]:hidden" />
      </div>
      <ol className="mt-5 divide-y">
        {(["setup", "approve"] as const).map((item) =>
          item === "setup" && !needsKey ? null : (
            <li key={item} className="flex items-start gap-3 py-3">
              <FirstRunIconTile
                size="sm"
                tone={item === "setup" ? "violet" : "sky"}
                icon={item === "setup" ? Link2 : Landmark}
              />
              <div>
                <p className="text-sm font-semibold">{t(item)}</p>
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                  {t(`${item}Hint`)}
                </p>
              </div>
            </li>
          ),
        )}
      </ol>
    </>
  );
}
