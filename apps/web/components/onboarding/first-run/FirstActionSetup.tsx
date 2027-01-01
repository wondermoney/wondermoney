"use client";

import {
  type FirstAction,
  type OnboardingGoal,
  planPaths,
  startingPoints,
} from "@wondermoney/shared/onboarding-goals";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import StatementImportFlow from "@/components/account/StatementImportFlow";
import { CardAccountSetup } from "@/components/activation/CardAccountSetup";
import {
  SignupJourneyFooter,
  SignupJourneyHeading,
} from "@/components/auth/SignupJourney";
import EnableBankingSetupWizard from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { useSimplefinAvailable } from "@/components/settings/Connections/SimplefinConnectButton";
import SimplefinConnectDialog from "@/components/settings/Connections/SimplefinConnectDialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/Spinner";
import { useRouter } from "@/i18n/navigation";
import { writableAccounts } from "@/lib/account/account-access";
import { createdAccountHref } from "@/lib/account/offline-account-success";
import { useBankConnectionResult } from "@/lib/account/useBankConnectionResult";
import useAccounts, { type Account } from "@/lib/api/account/useAccounts";
import {
  useConfirmedFeature,
  useInstancePending,
} from "@/lib/api/instance/useInstance";
import useBankLinkCredential from "@/lib/api/user/useBankLinkCredential";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { buildOnboardingConnectRedirectPage } from "@/lib/onboarding/first-run/connect-redirect";
import {
  FIRST_RUN_RESTORE_ROUTE,
  getFirstRunStepRoute,
  patchFirstRunState,
} from "@/lib/onboarding/firstRunOnboarding";

import StartingPoint from "./StartingPoint";

type Dialog = "setup" | "bank" | "manual" | "import" | "simplefin" | "card";

export default function FirstActionSetup({
  goal,
  userId,
  finish,
}: {
  goal: OnboardingGoal;
  userId: string;
  finish: (destination?: string) => void;
}) {
  const t = useTranslations("onboarding");
  const locale = useLocale();
  const router = useRouter();
  const { viewer } = useHouseholdWriteAccess();
  const enableBanking = useConfirmedFeature(
    (f) =>
      f.bankSync && (f.bankSyncProviders?.includes("enable_banking") ?? true),
  );
  const simplefin = useSimplefinAvailable();
  const fileStorage = useConfirmedFeature((f) => f.fileStorage);
  const instancePending = useInstancePending();
  const { credentialRequired, loading } = useBankLinkCredential({
    enabled: enableBanking && !viewer,
  });
  const result = useBankConnectionResult();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const { data } = useAccounts();
  const hasAccount = writableAccounts(data?.accounts ?? []).length > 0;
  const actions = startingPoints({
    connect: enableBanking || simplefin,
    fileStorage,
  });
  const close = () => setDialog(null);

  if (viewer)
    return (
      <>
        <SignupJourneyHeading
          title={t("firstAction.viewer.title")}
          description={t("firstAction.viewer.description")}
        />
        <SignupJourneyFooter>
          <Button onClick={() => finish()}>
            {t("firstAction.viewer.cta")}
          </Button>
        </SignupJourneyFooter>
      </>
    );

  const start = (action: FirstAction) => {
    switch (action) {
      case "portfolio":
      case "goal":
        return finish(planPaths[action]);
      case "budget":
        return finish("/budgets/wizard/visibility");
      case "connect":
        return setDialog(
          !enableBanking ? "simplefin" : credentialRequired ? "setup" : "bank",
        );
      default:
        return setDialog(action);
    }
  };
  const created = (account: Account | null) => {
    patchFirstRunState(
      { accountStep: "manual_added", manualAccountKey: account?.accountKey },
      userId,
    );
    finish(account ? createdAccountHref(account) : "/");
  };
  const sync = () => {
    patchFirstRunState(
      { accountStep: "connected", currentStep: "sync_value" },
      userId,
    );
    router.push(getFirstRunStepRoute("sync_value"));
  };

  if (
    (instancePending &&
      (goal === "all_in_one" || goal === "spending" || goal === "exploring")) ||
    (enableBanking &&
      loading &&
      (goal === "all_in_one" || goal === "exploring"))
  )
    return <Spinner />;
  return (
    <>
      {(result === "error" || result === "no_accounts") && (
        <p role="alert" className="text-destructive-text mb-4 text-sm">
          {t(
            result === "no_accounts"
              ? "firstRun.connect.noAccountsBanner"
              : "firstRun.connect.connectErrorBanner",
          )}
        </p>
      )}
      <StartingPoint
        goal={goal}
        simplefinOnly={!enableBanking && simplefin}
        actions={actions}
        start={start}
        needsKey={enableBanking && credentialRequired}
        hasAccount={hasAccount}
        simplefin={
          simplefin && enableBanking ? () => setDialog("simplefin") : undefined
        }
        onRestore={() => router.push(FIRST_RUN_RESTORE_ROUTE)}
      />
      {enableBanking && (
        <EnableBankingSetupWizard
          entry="first_run"
          open={dialog === "setup"}
          onOpenChange={(open) => setDialog(open ? "setup" : null)}
          onChooseBank={() => setDialog("bank")}
          onChooseManual={() => setDialog("manual")}
          onChooseImport={fileStorage ? () => setDialog("import") : undefined}
        />
      )}
      {dialog === "bank" && (
        <AccountAddSyncModal
          isOpen
          setOpen={close}
          page={buildOnboardingConnectRedirectPage(locale)}
        />
      )}
      {dialog === "simplefin" && (
        <SimplefinConnectDialog open onOpenChange={close} onConnected={sync} />
      )}
      {dialog === "manual" && (
        <AccountAddOfflineModal
          isOpen
          quickAdd
          closeModal={close}
          onSuccess={created}
        />
      )}
      {dialog === "card" && (
        <CardAccountSetup onCancel={close} onDone={created} />
      )}
      {dialog === "import" && (
        <StatementImportFlow open onClose={close} onImported={() => finish()} />
      )}
    </>
  );
}
