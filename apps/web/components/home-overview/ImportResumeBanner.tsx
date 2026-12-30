"use client";

import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { useConfirmedWriter } from "@/components/activation/useFirstAccountChoices";
import { Button } from "@/components/ui/button";
import { writableAccounts } from "@/lib/account/account-access";
import { track } from "@/lib/analytics/track";
import useAccounts from "@/lib/api/account/useAccounts";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import {
  type UnfinishedImport,
  useUnfinishedImport,
} from "@/lib/api/transaction-import/useUnfinishedImport";
import { useLocalStorageItem } from "@/lib/utils/useLocalStorageItem";

const Statement = dynamic(
  () => import("@/components/account/AccountTransactionImportModal"),
);
const Portfolio = dynamic(
  () => import("@/components/portfolio/PortfolioTransactionImportModal"),
);

const dismissalKey = "wm.dismissedImport";

function record(action: "shown" | "clicked" | "dismissed") {
  track("in_app_nudge_interacted", { action, nudge: "import_resume" });
}

export function ImportResumeBanner() {
  const writer = useConfirmedWriter();
  const files = useConfirmedFeature((features) => features.fileStorage);
  // Drop the open review too if this member can no longer import.
  return writer && files ? <WritableImportResume /> : null;
}

function WritableImportResume() {
  const t = useTranslations();
  const { data: session, isError, refetch } = useUnfinishedImport();
  const { data } = useAccounts();
  const stored = useLocalStorageItem(dismissalKey);
  const [dismissed, setDismissed] = useState<string>();
  const [review, setReview] = useState<UnfinishedImport>();
  const [expired, setExpired] = useState<string>();
  const shown = useRef<string>(undefined);
  const accounts = writableAccounts(data?.accounts ?? []).filter(
    (account) => !account.closed,
  );
  const key = session && `${session.kind}:${session.id}`;
  const visible =
    !review &&
    !isError &&
    key &&
    stored !== key &&
    dismissed !== key &&
    expired !== session.until &&
    (session.kind === "portfolio" || accounts.length > 0);

  useEffect(() => {
    if (!session || !visible) return;
    const remaining = Date.parse(session.until) - Date.now();
    const timeout = setTimeout(
      () => setExpired(session.until),
      Math.max(0, remaining),
    );
    if (remaining > 0 && shown.current !== key) {
      record("shown");
      shown.current = key;
    }
    return () => clearTimeout(timeout);
  }, [key, session, visible]);

  const setOpen = (open: boolean) => {
    if (!open) {
      setReview(undefined);
      void refetch();
    }
  };

  // Keep the open review mounted even when a refresh stops offering it on Home.
  if (review?.kind === "portfolio")
    return (
      <Portfolio isOpen setOpen={setOpen} trigger={null} resume={review} />
    );
  if (review && accounts.length)
    return (
      <Statement
        accounts={accounts}
        isOpen
        setOpen={setOpen}
        trigger={null}
        resume={review}
      />
    );
  if (!visible || !key) return null;
  return (
    <div className="flex items-center gap-2 rounded-lg border px-4 py-2 text-sm">
      <div className="flex flex-1 flex-wrap items-center gap-x-4">
        <span>{t("importRecovery.unfinished")}</span>
        <Button
          type="button"
          className="min-h-11 px-0"
          variant="link"
          onClick={() => {
            record("clicked");
            setReview(session);
          }}
        >
          {t("importRecovery.resume")}
        </Button>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11"
        aria-label={t("dismiss")}
        onClick={() => {
          record("dismissed");
          setDismissed(key);
          try {
            window.localStorage.setItem(dismissalKey, key);
          } catch {
            // The in-memory dismissal still lasts through this visit.
          }
        }}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
