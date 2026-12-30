"use client";

import { FileText, Landmark, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import { useStatementImportAvailable } from "@/components/account/StatementImportFlow";
import {
  type NoAccountOption,
  NoAccountOptionList,
} from "@/components/activation/NoAccountOptions";
import { useConfirmedWriter } from "@/components/activation/useFirstAccountChoices";
import { useSimplefinAvailable } from "@/components/settings/Connections/SimplefinConnectButton";
import SimplefinConnectDialog from "@/components/settings/Connections/SimplefinConnectDialog";
import { track } from "@/lib/analytics/track";
import { useSetupImpression } from "@/lib/analytics/use-setup-impression";
import { useFeature, useInstanceKnown, useStatementImport } from "@/lib/api/instance/useInstance";
import useAiHidden from "@/lib/api/user-preferences/useAiHidden";

/**
 * An account added by hand that holds no transaction yet: the ways to fill it, as one list with
 * an icon and one line each (`NoAccountOptionList`, as Home offers the first account). Import a
 * statement, only where the server takes statement files (`useStatementImportAvailable`); add a
 * transaction; or connect the bank instead, which adds the bank's accounts beside this one.
 *
 * Connecting opens the bank list, which starts the Enable Banking key setup first when one is
 * needed, or SimpleFIN on a server whose only bank provider it is; with neither, it is left out.
 * The dialogs mount on first use, so an empty account's page asks nothing of the bank until then.
 *
 * Every action writes, so the caller shows this only to someone who may change the account: not
 * to a household viewer, nor on an account shared with them to view. Mobile draws the same list
 * (`features/accounts/empty-account-actions.tsx`).
 */
export function EmptyAccountActions({
  covered,
  onAdd,
  onImport,
}: {
  covered: boolean;
  onAdd: () => void;
  onImport: () => void;
}) {
  const t = useTranslations("emptyManualAccount");
  const headingId = useId();
  const pdf = useStatementImport();
  const aiHidden = useAiHidden();
  const importAvailable = useStatementImportAvailable();
  // Off when the operator's BANK_PROVIDERS leaves Enable Banking out; an older API without the
  // list only had Enable Banking, so a missing list reads as on.
  const enableBankingAvailable = useFeature(
    (features) =>
      features.bankSyncProviders?.includes("enable_banking") ?? true,
  );
  const simplefinAvailable = useSimplefinAvailable();
  const connect = enableBankingAvailable
    ? "enable_banking"
    : simplefinAvailable
      ? "simplefin"
      : null;
  const [connectUsed, setConnectUsed] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const writer = useConfirmedWriter();
  const known = useInstanceKnown();
  const impression = useSetupImpression("empty_account_actions", true, writer && known && !covered && !connectOpen);

  const options: NoAccountOption[] = [
    {
      key: "add",
      icon: Pencil,
      label: t("add"),
      hint: t("addHint"),
      onSelect: () => {
        track("in_app_nudge_interacted", { nudge: "empty_account_actions", action: "clicked", choice: "add" });
        onAdd();
      },
    },
  ];
  if (importAvailable) {
    options.push({
      key: "import",
      icon: FileText,
      label: t("import"),
      hint: t(pdf && !aiHidden ? "importPdfHint" : "importHint"),
      onSelect: () => {
        track("in_app_nudge_interacted", { nudge: "empty_account_actions", action: "clicked", choice: "import" });
        onImport();
      },
    });
  }
  if (connect) {
    options.push({
      key: "connect",
      icon: Landmark,
      label: t("connect"),
      hint: t("connectHint"),
      onSelect: () => {
        track("in_app_nudge_interacted", { nudge: "empty_account_actions", action: "clicked", choice: "connect" });
        setConnectUsed(true);
        setConnectOpen(true);
      },
    });
  }

  return (
    <section
      ref={impression}
      aria-labelledby={headingId}
      className="mt-4 flex flex-col gap-2"
      data-testid="empty-account-actions"
    >
      <h2 id={headingId} className="text-foreground text-lg font-semibold">
        {t("title")}
      </h2>
      <NoAccountOptionList options={options} />
      {connectUsed && connect === "enable_banking" ? (
        <AccountAddSyncModal isOpen={connectOpen} setOpen={setConnectOpen} />
      ) : null}
      {connectUsed && connect === "simplefin" ? (
        <SimplefinConnectDialog
          open={connectOpen}
          onOpenChange={setConnectOpen}
        />
      ) : null}
    </section>
  );
}
