"use client";

import {
  ArrowLeft,
  ExternalLink,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import EnableBankingSetupWizard from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { saveBankAccountSyncReturnMarker } from "@/lib/account/bank-account-sync-return-marker";
import { track } from "@/lib/analytics/track";
import useBankList from "@/lib/api/banking/useBankList";
import useCreateRequisition from "@/lib/api/banking/useCreateRequisition";
import useBankLinkCredential from "@/lib/api/user/useBankLinkCredential";
import { getCountryCodeClient } from "@/lib/utils/countries";
import { SUPPORTED_BANK_COUNTRY_CODES } from "@/lib/utils/countries/bank-countries";
import { countryFlags } from "@/lib/utils/countries/country-flag";

import { Button } from "../ui/button";
import { ComboBox } from "../ui/combobox";
import { DrawerDialog } from "../ui/dialog-responsive";
import { Label } from "../ui/Label";
import { Spinner } from "../ui/Spinner";
import BankApplicationInactiveNotice, {
  isBankApplicationInactiveError,
  isBankKeyRefusedError,
} from "./BankApplicationInactiveNotice";
import BankLinkGuidance from "./BankLinkGuidance";
import BankList from "./BankList";

interface AccountAddSyncModalProps {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  page?: string;
}

const AccountAddSyncModal: React.FC<AccountAddSyncModalProps> = ({
  isOpen,
  setOpen,
  page = "accounts",
}) => {
  const t = useTranslations();
  // The user's own Enable Banking key, or the server's shared one when it covers this household.
  const {
    canLink,
    credentialRequired,
    loading: credentialLoading,
    ownKeyBanksLinked,
    sharedCredentialUnavailable,
  } = useBankLinkCredential();
  const [bankId, setBankId] = useState<string | null>(null);
  const [continueRequested, setContinueRequested] = useState(false);
  // Without a key the bank list waits for the setup wizard, which comes back here when done.
  const [wizardOpen, setWizardOpen] = useState(false);
  const expectationHeadingRef = useRef<HTMLHeadingElement>(null);
  const [country, setCountry] = useState<string>(() => getCountryCodeClient());
  const {
    data: bankListData,
    error: bankListError,
    isLoading: bankListLoading,
    isFetching,
  } = useBankList(country, {
    // Only once the dialog is open and a credential is confirmed. While the
    // credential query was still loading, `credentialRequired` read false, so
    // a closed dialog on /accounts asked for the bank list and the API answered
    // 400 "No Enable Banking credential configured" for every user without one.
    enabled: isOpen && !!country && canLink,
    staleTime: Infinity,
  });

  const {
    data: createRequisitionData,
    error: createRequisitionFailure,
    isError: createRequisitionError,
    isFetching: isFetchingRedirect,
    refetch: retryCreateRequisition,
  } = useCreateRequisition(bankId!, {
    enabled: Boolean(bankId) && continueRequested,
    retry: false,
  });

  useEffect(() => {
    if (bankId && !continueRequested) expectationHeadingRef.current?.focus();
  }, [bankId, continueRequested]);

  // Once the requisition URL is in hand the browser is leaving for the bank.
  // The effect runs once per URL; going back or closing clears it.
  const redirectUrl = continueRequested
    ? createRequisitionData?.redirectUrl
    : undefined;
  const redirectStarted = Boolean(redirectUrl);
  const leaveForBank = useEffectEvent((url: string) => {
    // How it ends is the server's bank_connection_completed or _failed.
    track("bank_connection_started", { provider: "enable_banking" });
    saveBankAccountSyncReturnMarker(page);
    window.location.href = url;
  });
  useEffect(() => {
    if (redirectUrl) leaveForBank(redirectUrl);
  }, [redirectUrl]);

  const onCloseModal = () => {
    setBankId(null);
    setContinueRequested(false);
    setOpen(false);
  };

  const onContinue = () => {
    if (isFetchingRedirect || redirectStarted) return;
    if (continueRequested) {
      void retryCreateRequisition();
      return;
    }
    setContinueRequested(true);
  };

  const onBack = () => {
    setBankId(null);
    setContinueRequested(false);
  };

  const selectedBank = bankListData?.find((bank) => bank.id === bankId);

  const countryOptions = Object.values(countryFlags)
    .filter((country) => SUPPORTED_BANK_COUNTRY_CODES.includes(country.code))
    .map((country) => ({
      label: `${country.emoji} ${country.name}`,
      value: country.code,
    }));

  return (
    <>
      <DrawerDialog
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) onCloseModal();
        }}
        title={
          bankId ? t("bank-connection-expectation-title") : t("add-account")
        }
        description={
          bankId
            ? t("bank-connection-expectation-description", {
                bank: selectedBank?.name ?? t("your-bank"),
              })
            : undefined
        }
        footer={
          bankId ? (
            <div className="flex w-full flex-col gap-2 sm:flex-row-reverse sm:justify-between">
              <Button
                type="button"
                className="h-11"
                onClick={onContinue}
                loading={isFetchingRedirect || redirectStarted}
                disabled={isFetchingRedirect || redirectStarted}
              >
                <ExternalLink className="size-4" aria-hidden="true" />
                {t("continue-to-bank")}
              </Button>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11"
                  onClick={onBack}
                  disabled={isFetchingRedirect || redirectStarted}
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                  {t("back")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11"
                  onClick={onCloseModal}
                  disabled={redirectStarted}
                >
                  {t("cancel")}
                </Button>
              </div>
            </div>
          ) : undefined
        }
      >
        <div className="flex min-h-0 w-full flex-col gap-4">
          {bankId ? (
            <div className="space-y-4">
              <h3 ref={expectationHeadingRef} tabIndex={-1} className="sr-only">
                {t("bank-connection-expectation-title")}
              </h3>
              {ownKeyBanksLinked !== null ? (
                <BankLinkGuidance
                  banksLinked={ownKeyBanksLinked}
                  bankName={selectedBank?.name ?? t("your-bank")}
                />
              ) : null}
              <div className="border-border bg-muted/40 rounded-lg border p-4">
                <ul className="space-y-4 text-sm">
                  <li className="flex gap-3">
                    <ExternalLink
                      className="text-muted-foreground mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t("bank-connection-expectation-leave")}</span>
                  </li>
                  <li className="flex gap-3">
                    <ShieldCheck
                      className="text-muted-foreground mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t("bank-connection-expectation-read-only")}</span>
                  </li>
                  <li className="flex gap-3">
                    <LockKeyhole
                      className="text-muted-foreground mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t("bank-connection-expectation-credentials")}</span>
                  </li>
                </ul>
              </div>
              <div aria-live="polite" aria-atomic="true" className="min-h-5">
                {isFetchingRedirect || redirectStarted ? (
                  <div className="text-muted-foreground flex items-center gap-2 text-sm">
                    <Spinner />
                    <span>{t("redirecting-to-bank")}</span>
                  </div>
                ) : createRequisitionError &&
                  isBankApplicationInactiveError(createRequisitionFailure) ? (
                  <BankApplicationInactiveNotice visible={isOpen && !wizardOpen} />
                ) : createRequisitionError &&
                  isBankKeyRefusedError(createRequisitionFailure) ? (
                  <BankApplicationInactiveNotice keyRefused visible={isOpen && !wizardOpen} />
                ) : createRequisitionError ? (
                  <p className="text-destructive-text text-sm" role="alert">
                    {t("bank-connection-redirect-error")}
                  </p>
                ) : null}
              </div>
            </div>
          ) : credentialLoading ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : credentialRequired ? (
            <div className="border-border text-muted-foreground flex flex-col items-start gap-3 rounded-lg border p-4">
              <p className="text-foreground text-sm font-semibold">
                {t("bankProviderCredentialRequired.title")}
              </p>
              <p className="text-sm">
                {t("bankProviderCredentialRequired.body")}
              </p>
              {sharedCredentialUnavailable ? (
                <p className="text-sm">
                  {t("bankProviderCredentialRequired.sharedUnavailable")}
                </p>
              ) : null}
              <Button
                type="button"
                onClick={() => {
                  onCloseModal();
                  setWizardOpen(true);
                }}
              >
                {t("bankProviderCredentialRequired.cta")}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="country">{t("country")}</Label>
                <ComboBox
                  id="country"
                  defaultValue={country}
                  triggerClassName="h-11 w-full"
                  options={countryOptions}
                  onSelect={(opt) => setCountry(opt?.value ?? "")}
                />
              </div>
              {isFetching && bankListLoading ? (
                <Spinner />
              ) : isBankApplicationInactiveError(bankListError) ? (
                <BankApplicationInactiveNotice visible={isOpen && !wizardOpen} />
              ) : isBankKeyRefusedError(bankListError) ? (
                <BankApplicationInactiveNotice keyRefused visible={isOpen && !wizardOpen} />
              ) : country && bankListData ? (
                <BankList bankList={bankListData} onClick={setBankId} />
              ) : null}
            </>
          )}
        </div>
      </DrawerDialog>
      <EnableBankingSetupWizard
        entry="bank_picker"
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onChooseBank={() => setOpen(true)}
      />
    </>
  );
};

export default AccountAddSyncModal;
