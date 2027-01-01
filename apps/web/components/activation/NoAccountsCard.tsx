"use client";

import { firstAccountOffer } from "@wondermoney/shared/analytics";
import {
  type FirstAction,
  type OnboardingGoal,
  planPaths,
  startingPoints,
} from "@wondermoney/shared/onboarding-goals";
import { FileText, Landmark, Pencil } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import AccountAddModal from "@/components/account/AccountCreateModal";
import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import StatementImportFlow, {
  useStatementImportAvailable,
} from "@/components/account/StatementImportFlow";
import { ExampleDataOption } from "@/components/example/ExampleDataOption";
import EnableBankingSetupWizard from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { useSimplefinAvailable } from "@/components/settings/Connections/SimplefinConnectButton";
import { useRouter } from "@/i18n/navigation";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import useAccounts from "@/lib/api/account/useAccounts";
import { useFeature, useInstanceKnown } from "@/lib/api/instance/useInstance";
import useBankLinkCredential from "@/lib/api/user/useBankLinkCredential";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

import { CardAccountSetup } from "./CardAccountSetup";
import { EmptyHome } from "./EmptyHome";
import { NoAccountOptionList } from "./NoAccountOptions";
import { useConfirmedWriter, useFirstAccountChoices } from "./useFirstAccountChoices";

/**
 * Home for a household with no accounts at all: the available ways in, each opening the flow the
 * rest of the app already uses. "Connect a bank" opens the Enable Banking setup wizard when a
 * key is still needed and Enable Banking is the only bank provider, and the wizard goes on to
 * the bank list; otherwise it opens the add-account dialog, which knows which bank providers
 * this server has. The other two are the ones first run offers after skipping the bank.
 *
 * A link can open one of the three straight away with `?start=connect`, `import` or `manual` (the
 * activation email links each). Statement links also work with existing accounts. The parameter
 * then leaves the address, so a reload does not open it again.
 *
 * It shows only while the account list is loaded and empty, so the first account takes it
 * away, and never to a household viewer, who cannot add one. A dialog already open stays mounted after that, until it is closed: importing a
 * statement creates the account first and then opens the import on it. With accounts and no
 * dialog open, nothing mounts, so the dialogs' own requests are not made for everyone.
 *
 * An account added by hand opens on its own page, which offers its first transactions: a
 * statement to import or one to add.
 */
export function NoAccountsCard({
  goal,
  hideOptions = false,
  homeReady = true,
}: { goal?: OnboardingGoal; hideOptions?: boolean; homeReady?: boolean } = {}) {
  const t = useTranslations("homeOverview.noAccounts");
  const router = useRouter();
  const openCreatedAccount = useOpenCreatedAccount();
  const { visible, canImport } = useAccountOptions();
  const headingId = useId();
  const importAvailable = useStatementImportAvailable();
  const [addOpen, setAddOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  // Asked only while the card shows, so a household with accounts makes no request for it.
  const { credentialRequired, loading: credentialLoading } =
    useBankLinkCredential({ enabled: visible });
  const instanceKnown = useInstanceKnown();
  const enableBankingAvailable = useFeature(
    (features) =>
      features.bankSyncProviders?.includes("enable_banking") ?? features.bankSync,
  );
  const simplefinAvailable = useSimplefinAvailable();
  const canConnect = enableBankingAvailable || simplefinAvailable;
  // Where "Connect a bank" leads, once the server's providers and the key are known; until
  // then a press waits for the answer rather than guess (SimpleFIN reads as off while unknown).
  const connectPath =
    !instanceKnown || (enableBankingAvailable && credentialLoading)
      ? null
      : credentialRequired && enableBankingAvailable && !simplefinAvailable
        ? "wizard"
        : "add";
  const [connectRequested, setConnectRequested] = useState(false);
  const start = useSearchParams().get("start");
  const [startHandled, setStartHandled] = useState(false);
  // A lapse email can arrive after an account was added. The same flow handles both cases.
  const canStart = visible || (start === "import" && canImport);
  if (start && !startHandled && canStart && instanceKnown) {
    setStartHandled(true);
    if (start === "connect") setConnectRequested(true);
    else if (start === "import" && importAvailable) setImportOpen(true);
    else if (start === "manual") setManualOpen(true);
  }
  useEffect(() => {
    if (!startHandled) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("start");
    // `null`, so Next updates `useSearchParams` too: a write with its own state leaves the parameter
    // there, and the member filter would write it back.
    window.history.replaceState(null, "", url);
  }, [startHandled]);
  if (connectRequested && connectPath) {
    setConnectRequested(false);
    if (connectPath === "wizard") setWizardOpen(true);
    else if (canConnect) setAddOpen(true);
  }

  const writer = useConfirmedWriter();
  const covered = addOpen || syncOpen || manualOpen || importOpen || wizardOpen || cardOpen || connectRequested;
  const ready = writer && homeReady && instanceKnown && !covered;
  const { section, select } = useFirstAccountChoices(
    firstAccountOffer([
      "manual",
      ...(importAvailable ? ["import"] : []),
      ...(canConnect ? ["connect"] : []),
    ]),
    visible && !hideOptions && !goal,
    ready,
  );

  if (
    (!visible || hideOptions) &&
    !cardOpen &&
    !addOpen &&
    !syncOpen &&
    !manualOpen &&
    !importOpen &&
    !wizardOpen
  )
    return null;

  const startAction = (action: FirstAction) => {
    switch (action) {
      case "connect":
        return setConnectRequested(true);
      case "manual":
        return setManualOpen(true);
      case "import":
        return setImportOpen(true);
      case "card":
        return setCardOpen(true);
      case "budget":
        return router.push("/budgets/wizard/visibility");
      default:
        return router.push(planPaths[action]);
    }
  };

  return (
    <>
      {visible && !hideOptions && goal ? (
        <EmptyHome
          goal={goal}
          ready={ready}
          actions={startingPoints({
            connect: canConnect,
            fileStorage: importAvailable,
          })}
          start={startAction}
        />
      ) : visible && !hideOptions ? (
        <section
          ref={section}
          aria-labelledby={headingId}
          className="flex flex-col gap-2 pt-2"
        >
          <h2 id={headingId} className="text-foreground text-sm font-medium">
            {t("title")}
          </h2>
          <NoAccountOptionList
            options={[
              {
                key: "manual",
                icon: Pencil,
                label: t("manual"),
                hint: t("manualHint"),
                onSelect: () => {
                  select("manual");
                  setManualOpen(true);
                },
              },
              ...(importAvailable
                ? [
                    {
                      key: "import",
                      icon: FileText,
                      label: t("import"),
                      hint: t("importHint"),
                      onSelect: () => {
                        select("import");
                        setImportOpen(true);
                      },
                    },
                  ]
                : []),
              ...(canConnect
                ? [
                    {
                      key: "connect",
                      icon: Landmark,
                      label: t("connect"),
                      onSelect: () => {
                        select("connect");
                        setConnectRequested(true);
                      },
                    },
                  ]
                : []),
            ]}
          />
          <ExampleDataOption source="home" />
        </section>
      ) : null}

      <AccountAddModal
        isOpen={addOpen}
        setOpen={setAddOpen}
        onAddSyncAccountClick={() => {
          setAddOpen(false);
          setSyncOpen(true);
        }}
        onAddOfflineAccountClick={() => {
          setAddOpen(false);
          setManualOpen(true);
        }}
        trigger={false}
      />
      <AccountAddSyncModal isOpen={syncOpen} setOpen={setSyncOpen} />
      <EnableBankingSetupWizard
        entry="home_card"
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onChooseBank={() => setSyncOpen(true)}
        onChooseManual={() => {
          setWizardOpen(false);
          setManualOpen(true);
        }}
        onChooseImport={() => setImportOpen(true)}
      />
      <AccountAddOfflineModal
        isOpen={manualOpen}
        quickAdd
        closeModal={() => setManualOpen(false)}
        onSuccess={openCreatedAccount}
      />
      {cardOpen && (
        <CardAccountSetup
          onCancel={() => setCardOpen(false)}
          onDone={(account) => {
            setCardOpen(false);
            openCreatedAccount(account);
          }}
        />
      )}
      {importAvailable ? (
        <StatementImportFlow
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={() => setImportOpen(false)}
        />
      ) : null}
    </>
  );
}

/**
 * Whether Home shows the card: the account list has loaded and holds nothing (not while it
 * loads, nor after it failed), and the person may add an account (not a household viewer).
 */
export function useNoAccountsCardShown(): boolean {
  return useAccountOptions().visible;
}

function useAccountOptions() {
  const { data, isSuccess } = useAccounts();
  const { viewer } = useHouseholdWriteAccess();
  const canImport = isSuccess && !viewer;
  return {
    canImport,
    visible: canImport && (data?.accounts?.length ?? 0) === 0,
  };
}
