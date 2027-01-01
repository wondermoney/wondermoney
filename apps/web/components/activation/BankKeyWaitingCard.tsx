"use client";

import { Landmark } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import {
  BANK_KEY_STEP_PARAM,
  ENABLE_BANKING_SETUP_STEPS,
  type EnableBankingSetupStep,
} from "@/components/settings/BankProvider/enable-banking-setup-steps";
import EnableBankingSetupWizard from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/track";
import { useSetupImpression } from "@/lib/analytics/use-setup-impression";
import { useFeature, useInstanceKnown } from "@/lib/api/instance/useInstance";
import useBankLinkCredential from "@/lib/api/user/useBankLinkCredential";
import useEnableBankingCredential, {
  type EnableBankingCredentialResponse,
} from "@/lib/api/user/useEnableBankingCredential";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

import { useConfirmedWriter } from "./useFirstAccountChoices";

/** Whether a generated key waits for activation while the person has no active key. */
export function isBankKeyWaiting(
  credential: EnableBankingCredentialResponse | undefined,
): boolean {
  return Boolean(credential?.pending) && credential?.status !== "active";
}

function parseSetupStep(value: string | null): EnableBankingSetupStep | null {
  return ENABLE_BANKING_SETUP_STEPS.find((step) => step === value) ?? null;
}

export function useBankKeyWaiting() {
  const enableBanking = useFeature(
    (features) =>
      features.bankSyncProviders?.includes("enable_banking") ?? true,
  );
  const { data: credential, isSuccess } = useEnableBankingCredential({
    enabled: enableBanking,
  });
  // The server's shared key covers the household: a personal key waiting is not needed to link.
  const { credentialRequired, loading } = useBankLinkCredential({ enabled: enableBanking });
  const { canWrite, checking } = useHouseholdWriteAccess();
  const waiting =
    enableBanking && isSuccess && isBankKeyWaiting(credential) && credentialRequired && canWrite;
  return { waiting, enableBanking, credential, credentialRequired, loading: loading || checking, canWrite, isSuccess };
}

/**
 * Home's notice for a bank key that waits for activation: while the person's generated Enable
 * Banking key is pending and none of theirs is active, it says so, with the day it lapses, and
 * "Continue" opens the setup where they left off (the server's pending key, then the step this
 * browser remembers). Once the key is active, or it lapses, it goes. It never shows to a household
 * viewer, nor where the server's shared key covers the household (`useBankLinkCredential`), which
 * links banks without a key of its own.
 *
 * It also answers a link with `?bankKeyStep=<step>`: once the person's key is known, the setup
 * opens at that step (when the waiting key allows it) and the parameter leaves the address, so a
 * reload does not open it again. Without a waiting key the setup still opens, where it otherwise
 * would; with an active one there is nothing left to set up.
 */
export function BankKeyWaitingCard() {
  const t = useTranslations("homeOverview.bankKeyWaiting");
  const format = useFormatter();
  const { waiting, enableBanking, credential, credentialRequired, loading, canWrite, isSuccess } = useBankKeyWaiting();
  const [wizardOpen, setWizardOpen] = useState(false);
  // Once opened, the setup stays mounted: closing it can hand over to the manual form or the import.
  const [wizardUsed, setWizardUsed] = useState(false);
  const [bankListOpen, setBankListOpen] = useState(false);
  const [requestedStep, setRequestedStep] =
    useState<EnableBankingSetupStep | null>(null);

  const linkStep = useSearchParams().get(BANK_KEY_STEP_PARAM);
  const [linkHandled, setLinkHandled] = useState(false);
  if (linkStep !== null && !linkHandled && isSuccess && !loading) {
    setLinkHandled(true);
    const step = parseSetupStep(linkStep);
    if (enableBanking && canWrite && credentialRequired && credential?.status !== "active" &&
        (linkStep === "resume" || (step && step !== "done"))) {
      setRequestedStep(step);
      setWizardOpen(true);
      setWizardUsed(true);
    }
  }
  useEffect(() => {
    if (!linkHandled) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(BANK_KEY_STEP_PARAM)) return;
    // A shared link, a reminder and signing in again also use bankKeyStep.
    // Only an explicitly requested email carries this fixed marker.
    if (url.searchParams.get("bankKeyHandoff") === "email" &&
        requestedStep && requestedStep !== "done") {
      track("bank_key_setup_link_opened", { step: requestedStep });
    }
    url.searchParams.delete("bankKeyHandoff");
    url.searchParams.delete(BANK_KEY_STEP_PARAM);
    // `null`, so Next updates `useSearchParams` too: a write with its own state leaves the parameter
    // there, and the member filter would write it back.
    window.history.replaceState(null, "", url);
  }, [linkHandled, requestedStep]);

  const expiresAt = credential?.pending?.expiresAt;
  const writer = useConfirmedWriter();
  const known = useInstanceKnown();
  const impression = useSetupImpression(
    "waiting_bank_key_card", expiresAt, writer && known && waiting && !loading && !wizardOpen && !bankListOpen,
  );
  if (!waiting && !wizardUsed) return null;

  return (
    <>
      {waiting ? (
        <Alert ref={impression} role="status" data-testid="bank-key-waiting">
          <Landmark className="size-4" aria-hidden="true" />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <AlertTitle>{t("title")}</AlertTitle>
              <AlertDescription className="text-muted-foreground">
                {expiresAt
                  ? t("body", {
                      date: format.dateTime(new Date(expiresAt), {
                        day: "numeric",
                        month: "long",
                      }),
                    })
                  : t("bodyNoDate")}
              </AlertDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="self-start sm:self-center"
              onClick={() => {
                track("in_app_nudge_interacted", {
                  action: "clicked",
                  nudge: "waiting_bank_key_card",
                });
                setWizardOpen(true);
                setWizardUsed(true);
              }}
            >
              {t("continue")}
            </Button>
          </div>
        </Alert>
      ) : null}
      <EnableBankingSetupWizard
        entry="home_card"
        open={wizardOpen}
        requestedStep={requestedStep}
        onOpenChange={(open) => {
          setWizardOpen(open);
          if (!open) setRequestedStep(null);
        }}
        onChooseBank={() => setBankListOpen(true)}
      />
      <AccountAddSyncModal isOpen={bankListOpen} setOpen={setBankListOpen} />
    </>
  );
}
