"use client";

import { KeyRound, Link as LinkIcon, Plus, Unlink } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import EnableBankingSetupWizard from "@/components/settings/BankProvider/EnableBankingSetupWizard";
import { useSimplefinAvailable } from "@/components/settings/Connections/SimplefinConnectButton";
import SimplefinConnectDialog from "@/components/settings/Connections/SimplefinConnectDialog";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Spinner } from "@/components/ui/Spinner";
import { Heading, Text } from "@/components/ui/Typography";
import { useFeature } from "@/lib/api/instance/useInstance";
import useBankLinkCredential from "@/lib/api/user/useBankLinkCredential";
import { getDocsLink } from "@/lib/docs-links";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { cn } from "@/lib/utils";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "../ui/accordion";
import OpenBankingNotice from "./OpenBankingNotice";

// Each choice fills its grid cell, including where Button defaults to lg:h-10.
const accountChoiceClassName =
  "relative flex h-full flex-1 flex-col items-center justify-start gap-4 p-4 whitespace-normal lg:h-full";

interface AccountAddModalProps {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  onAddSyncAccountClick: () => void;
  onAddOfflineAccountClick: () => void;
  trigger?: false | React.ReactNode;
}

const AccountAddModal: React.FC<AccountAddModalProps> = ({
  isOpen,
  setOpen,
  onAddSyncAccountClick,
  onAddOfflineAccountClick,
  trigger,
}) => {
  const t = useTranslations();
  const linkedAccountsLink = getDocsLink("connectBankAccount", useLocale());
  // The user's own Enable Banking key, or the server's shared one when it covers this household.
  const {
    credentialRequired,
    loading: credentialLoading,
    sharedCredentialUnavailable,
  } = useBankLinkCredential();
  // Off when the operator's BANK_PROVIDERS leaves Enable Banking out (SimpleFIN only, say). An
  // older API without the list only had Enable Banking, so a missing list reads as on.
  const enableBankingAvailable = useFeature(
    (features) =>
      features.bankSyncProviders?.includes("enable_banking") ?? true,
  );
  const simplefinAvailable = useSimplefinAvailable();
  const [isSimplefinOpen, setIsSimplefinOpen] = useState(false);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const { viewer: isViewer } = useHouseholdWriteAccess();

  return (
    <>
      <DrawerDialog
        open={isOpen}
        onOpenChange={setOpen}
        title={t("add-account")}
        trigger={
          trigger === false
            ? undefined
            : (trigger ?? (
                <Button>
                  <Plus className="size-4" />
                  {t("add-account")}
                </Button>
              ))
        }
      >
        <div className="flex flex-col gap-6">
          <div
            className={cn(
              "grid grid-cols-1 gap-2 px-2 md:gap-6",
              enableBankingAvailable && "md:grid-cols-2",
            )}
          >
            {!enableBankingAvailable ? null : credentialLoading ? (
              <div className="border-border bg-muted/40 relative flex h-full flex-1 flex-col items-center justify-center gap-4 rounded-lg border p-4">
                <Spinner />
              </div>
            ) : credentialRequired && isViewer ? (
              // A viewer cannot link a bank, so there is nothing to set up: say why, offer nothing.
              <div
                aria-disabled="true"
                className="border-border bg-muted/40 text-muted-foreground relative flex h-full flex-1 flex-col items-center justify-start gap-4 rounded-lg border p-4 whitespace-normal"
              >
                <div className="bg-background text-muted-foreground rounded-full p-2">
                  <KeyRound />
                </div>
                <Heading variant="h3" className="text-foreground text-lg">
                  {t("linked")}
                </Heading>
                <Text variant="smallText" className="text-muted-foreground">
                  {t("bankProviderCredentialRequired.body")}
                </Text>
              </div>
            ) : credentialRequired ? (
              // The linked option still leads somewhere without a key: the setup wizard, which
              // goes on to the bank list once the key is active.
              <Button
                className={accountChoiceClassName}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  setIsWizardOpen(true);
                }}
              >
                <div className="bg-background text-primary rounded-full p-2">
                  <KeyRound />
                </div>
                <Heading variant="h3" className="text-primary-foreground text-lg">
                  {t("linked")}
                </Heading>
                <Text variant="smallText" className="text-primary-foreground">
                  {t("bankProviderCredentialRequired.body")}
                </Text>
                {sharedCredentialUnavailable ? (
                  <Text variant="smallText" className="text-primary-foreground">
                    {t("bankProviderCredentialRequired.sharedUnavailable")}
                  </Text>
                ) : null}
                <span className="text-primary-foreground text-sm font-semibold underline underline-offset-2">
                  {t("bankProviderCredentialRequired.cta")}
                </span>
              </Button>
            ) : (
              <Button
                className={accountChoiceClassName}
                onClick={(e) => {
                  e.stopPropagation();
                  onAddSyncAccountClick();
                }}
              >
                <div className="bg-background text-primary rounded-full p-2">
                  <LinkIcon />
                </div>
                <Heading variant="h3" className="text-primary-foreground text-lg">
                  {t("linked")}
                </Heading>
                <Text variant="smallText" className="text-primary-foreground">
                  {t("add-linked-account-description")}
                </Text>
              </Button>
            )}
            <Button
              className={accountChoiceClassName}
              onClick={(e) => {
                e.stopPropagation();
                onAddOfflineAccountClick();
              }}
              variant="outline"
            >
              <div className="bg-primary rounded-full p-2 text-white">
                <Unlink />
              </div>
              <Heading variant="h3" className="text-primary text-lg">
                {t("unlinked")}
              </Heading>
              <Text variant="smallText" className="text-primary">
                {t("add-unlinked-account-description")}
              </Text>
            </Button>
          </div>
          {simplefinAvailable ? (
            <div className="flex flex-col items-start gap-2 px-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <Text variant="smallText" className="text-muted-foreground">
                {t("simplefin.offer")}
              </Text>
              <Button
                type="button"
                variant="secondary"
                className="shrink-0"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  setIsSimplefinOpen(true);
                }}
              >
                {t("simplefin.connect")}
              </Button>
            </div>
          ) : null}
          <Accordion
            type="single"
            collapsible
            className="bg-background/80 max-h-[200px] overflow-y-auto rounded-lg border px-3"
          >
            <AccordionItem value="open-banking-info" className="border-b-0">
              <AccordionTrigger className="text-left text-sm font-semibold">
                {t("faq-open-banking-title")}
              </AccordionTrigger>
              <AccordionContent className="text-foreground text-left">
                <div className="space-y-3">
                  <OpenBankingNotice />
                  <a
                    className="text-sm font-semibold underline underline-offset-2"
                    href={linkedAccountsLink}
                    target="_blank"
                  >
                    {t("faq-account-how")}
                  </a>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </div>
      </DrawerDialog>
      <SimplefinConnectDialog
        open={isSimplefinOpen}
        onOpenChange={setIsSimplefinOpen}
      />
      <EnableBankingSetupWizard
        entry="add_account"
        open={isWizardOpen}
        onOpenChange={setIsWizardOpen}
        onChooseBank={onAddSyncAccountClick}
      />
    </>
  );
};

export default AccountAddModal;
