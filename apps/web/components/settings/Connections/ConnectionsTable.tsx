"use client";

import { intlFormatDistance } from "date-fns";
import { History, Loader2, RefreshCw, RefreshCwOff } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { isBankKeyRefusedError } from "@/components/account/BankApplicationInactiveNotice";
import { Table } from "@/components/ui/Table";
import { ColumnDef, createColumnHelper } from "@/components/ui/Table/features";
import { Text } from "@/components/ui/Typography";
import { saveBankAccountSyncReturnMarker } from "@/lib/account/bank-account-sync-return-marker";
import useBankList from "@/lib/api/banking/useBankList";
import useCreateRequisition from "@/lib/api/banking/useCreateRequisition";
import {
  Account,
  EnableBankingRequisition,
  getRequisitionKey,
  Requisition,
} from "@/lib/api/user/useRequisitions";

import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import BankConnectionUnsyncModal from "../../user/BankConnectionUnsyncModal";
import SyncHistoryDrawer from "./SyncHistoryDrawer";

function isEnableBankingRequisition(
  requisition: Requisition,
): requisition is EnableBankingRequisition {
  return requisition.provider === "EnableBanking";
}

/**
 * An Enable Banking row offers "Reconnect" when the API reads its consent as
 * ending soon, ended, or ended early by the bank. Enable Banking's consent has
 * a real expiry and no renew endpoint, so renewing means a brand-new
 * connection; the API keeps the existing accounts when it links.
 */
const RECONNECTABLE_CONSENT = new Set<string>(["expiring", "expired", "revoked"]);

function needsRenewal(requisition: Requisition): boolean {
  return (
    isEnableBankingRequisition(requisition) &&
    RECONNECTABLE_CONSENT.has(requisition.consentStatus)
  );
}

interface ConnectionsTableProps {
  data: Requisition[];
  /** A household viewer: sync history only, no reconnecting or removing. */
  readOnly?: boolean;
}

const ConnectionsTable: React.FC<ConnectionsTableProps> = ({
  data,
  readOnly = false,
}) => {
  const t = useTranslations();
  const locale = useLocale();
  const [isUnsyncAccountModalOpen, setIsUnsyncAccountModalOpen] =
    useState(false);
  const [historyConnection, setHistoryConnection] = useState<{
    connectionId: number;
    institutionName: string | null;
  } | null>(null);
  const [selectedRequisitionData, setSelectedRequisitionData] = useState<{
    id: number;
    accountNames: string[];
  } | null>(null);

  const openUnsyncAccountModal = useCallback(
    (requisitionKey: number) => {
      const requisition = data.find(
        (requisition) => getRequisitionKey(requisition) === requisitionKey,
      );
      if (!requisition) {
        return;
      }
      setSelectedRequisitionData({
        id: requisitionKey,
        accountNames: requisition.accounts.flatMap((account) =>
          account.accountName ? [account.accountName] : [],
        ),
      });
      setIsUnsyncAccountModalOpen(true);
    },
    [data],
  );

  // Reconnecting an Enable Banking row means starting a brand-new connection
  // flow for the same bank — there's no renew endpoint (plan §5). This
  // reuses `useCreateRequisition` exactly the way the initial bank-connect
  // flow does (see AccountCreateSyncModal.tsx): resolve the bank's id from
  // its country's bank list by name, fetch a fresh redirect URL, then send
  // the browser to the bank's consent page.
  //
  // Routed back through "accounts" (not "settings") on purpose: that page
  // already has the full post-redirect success/error handling
  // (accounts-client.tsx's `bankSyncStatus` machinery) — Settings has no
  // equivalent callback handling built yet, and duplicating it here would be
  // a much bigger change than "wire the button".
  const [reconnectTarget, setReconnectTarget] = useState<{
    key: number;
    country: string;
    name: string;
  } | null>(null);

  const { data: reconnectBankList, error: reconnectBankListError, isError: isReconnectBankListError } =
    useBankList(reconnectTarget?.country ?? "", {
      enabled: !!reconnectTarget,
    });

  const reconnectBankId = useMemo(() => {
    if (!reconnectTarget || !reconnectBankList) return null;
    return (
      reconnectBankList.find((bank) => bank.name === reconnectTarget.name)
        ?.id ?? null
    );
  }, [reconnectTarget, reconnectBankList]);

  const bankListLoadedWithoutMatch = !!(
    reconnectTarget &&
    reconnectBankList &&
    !reconnectBankId
  );

  const {
    data: reconnectRequisitionData,
    error: reconnectRequisitionError,
    isError: isReconnectRequisitionError,
  } = useCreateRequisition(reconnectBankId ?? "", {
    enabled: !!reconnectBankId,
    // The API takes the bank's accounts without an IBAN by name only from this connection.
    reconnectConnectionId: reconnectTarget?.key ?? null,
    retry: false,
  });

  useEffect(() => {
    if (reconnectRequisitionData?.redirectUrl) {
      saveBankAccountSyncReturnMarker("accounts");
      window.location.href = reconnectRequisitionData.redirectUrl;
    }
  }, [reconnectRequisitionData?.redirectUrl]);

  useEffect(() => {
    if (!reconnectTarget) return;
    if (
      isReconnectBankListError ||
      isReconnectRequisitionError ||
      bankListLoadedWithoutMatch
    ) {
      const keyRefused =
        isBankKeyRefusedError(reconnectBankListError) ||
        isBankKeyRefusedError(reconnectRequisitionError);
      toast.error(keyRefused ? t("bankProviderApplicationInactive.bodyKeyRefused") : t("reconnect-error"));
      // Responds to a failed query: the toast is a side effect, and clearing
      // the target with it keeps the error from being reported twice.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
      setReconnectTarget(null);
    }
  }, [
    reconnectTarget,
    isReconnectBankListError,
    isReconnectRequisitionError,
    bankListLoadedWithoutMatch,
    reconnectBankListError,
    reconnectRequisitionError,
    t,
  ]);

  const onReconnectClick = useCallback(
    (requisition: EnableBankingRequisition) => {
      setReconnectTarget({
        key: requisition.enableBankingConnectionKey,
        country: requisition.aspspCountry,
        name: requisition.aspspName,
      });
    },
    [],
  );

  const columnHelper = createColumnHelper<Requisition>();
  const columns: ColumnDef<Requisition, any>[] = [
    columnHelper.accessor("provider", {
      header: t("provider"),
      cell: (info) => {
        const requisition = info.row.original;
        if (isEnableBankingRequisition(requisition)) {
          return requisition.institution.logoUrl ? (
            <Image
              src={requisition.institution.logoUrl}
              alt={requisition.institution.name}
              width={120}
              height={18}
              style={{ objectFit: "contain" }}
            />
          ) : (
            <Text variant="smallText">{requisition.institution.name}</Text>
          );
        }
        return <Text variant="smallText">{requisition.provider}</Text>;
      },
    }),
    columnHelper.accessor("accounts", {
      header: t("accounts"),
      cell: (info) =>
        info.getValue().length > 0 && (
          <ul className="list-inside list-disc space-y-2">
            {info.getValue().map((acc: Account) => (
              <Text
                as="li"
                variant="smallText"
                key={acc.accountKey}
                className="whitespace-nowrap"
              >
                {acc.accountName?.trim() ? acc.accountName : t("unknown")}
              </Text>
            ))}
          </ul>
        ),
    }),
    columnHelper.accessor("expiresAt", {
      header: t("expires"),
      // Shared field name across both providers (see useRequisitions.ts) —
      // this rendering logic doesn't need to know which provider a row is.
      cell: (info) =>
        info.getValue() ? (
          <Text variant="span" className="whitespace-nowrap">
            {intlFormatDistance(new Date(info.getValue()), new Date(), {
              unit: "day",
              locale,
            })}
          </Text>
        ) : null,
    }),
    columnHelper.accessor("status", {
      header: t("status"),
      cell: (info) => {
        const requisition = info.row.original;
        if (isEnableBankingRequisition(requisition)) {
          if (requisition.consentStatus === "revoked") {
            return (
              <Badge variant="warning">{t("connection-consent-revoked")}</Badge>
            );
          }
          if (requisition.consentStatus === "expiring") {
            return (
              <Badge variant="warning">
                {t("connection-consent-expiring", {
                  days: requisition.daysUntilExpiry ?? 0,
                })}
              </Badge>
            );
          }
        }
        switch (info.getValue()) {
          case "created":
            return <Badge variant="secondary">{t("created")}</Badge>;
          case "authorized":
            return <Badge variant="secondary">{t("authorized")}</Badge>;
          case "linked":
            return <Badge>{t("connection-linked")}</Badge>;
          case "error":
            return <Badge variant="destructive">{t("error")}</Badge>;
          case "expired":
            return <Badge variant="warning">{t("expired")}</Badge>;
          default:
            return <Text variant="span">{t("unknown")}</Text>;
        }
      },
    }),
    columnHelper.display({
      header: t("actions"),
      id: "actions",
      cell: ({ row }) => {
        const requisition = row.original;
        const showReconnect =
          !readOnly &&
          isEnableBankingRequisition(requisition) &&
          needsRenewal(requisition);
        const isReconnectingThisRow =
          reconnectTarget?.key === getRequisitionKey(requisition);

        return (
          <div className="flex flex-wrap items-center gap-2">
            {isEnableBankingRequisition(requisition) ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-2"
                onClick={() =>
                  setHistoryConnection({
                    connectionId: requisition.enableBankingConnectionKey,
                    institutionName: requisition.institution.name,
                  })
                }
              >
                <History className="size-4" aria-hidden="true" />
                {t("bank-sync.history.action")}
              </Button>
            ) : null}
            {showReconnect ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-2"
                disabled={isReconnectingThisRow}
                onClick={() =>
                  onReconnectClick(requisition as EnableBankingRequisition)
                }
              >
                {isReconnectingThisRow ? (
                  <Loader2
                    className="size-4 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw className="size-4" aria-hidden="true" />
                )}
                {t("reconnect")}
              </Button>
            ) : null}
            {readOnly ? null : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11"
                aria-label={t("unsync-account")}
                onClick={() =>
                  openUnsyncAccountModal(getRequisitionKey(requisition))
                }
              >
                <RefreshCwOff className="size-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        );
      },
    }),
  ];

  return (
    <>
      <Table columns={columns} data={data} />
      {selectedRequisitionData ? (
        <BankConnectionUnsyncModal
          isOpen={isUnsyncAccountModalOpen}
          closeModal={() => setIsUnsyncAccountModalOpen(false)}
          requisitionData={selectedRequisitionData}
        />
      ) : null}
      <SyncHistoryDrawer
        open={historyConnection !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryConnection(null);
        }}
        connectionId={historyConnection?.connectionId ?? null}
        institutionName={historyConnection?.institutionName ?? null}
      />
    </>
  );
};

export default ConnectionsTable;
