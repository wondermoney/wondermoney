"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import AccountAddModal from "@/components/account/AccountCreateModal";
import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import ExistingAccountOffers from "@/components/banking/ExistingAccountOffers";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { Spinner } from "@/components/ui/Spinner";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import useBankConnections, {
  simplefinConnections,
} from "@/lib/api/banking/useBankConnections";
import { useFeature } from "@/lib/api/instance/useInstance";
import useRequisitions from "@/lib/api/user/useRequisitions";
import { useUser } from "@/lib/auth/user-context";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

import { Heading, Text } from "../../ui/Typography";
import ConnectionsTable from "./ConnectionsTable";
import { LegacyBankMigration } from "./LegacyBankMigration";
import SimplefinConnectButton, {
  useSimplefinAvailable,
} from "./SimplefinConnectButton";
import SimplefinConnectionsTable from "./SimplefinConnectionsTable";

export default function Connections() {
  const t = useTranslations();
  const user = useUser();
  // A viewer adds no account and links no bank; the API refuses both.
  const { canWrite } = useHouseholdWriteAccess();
  // Off when the server offers only SimpleFIN, which has its own button (as in the Add account dialog).
  const enableBankingAvailable = useFeature(
    (features) =>
      features.bankSyncProviders?.includes("enable_banking") ?? true,
  );
  const {
    data: requisitionsData,
    isLoading: isLoadingRequisitionData,
    error: requisitionsDataError,
    isError: requisitionsFailed,
    refetch: refetchRequisitions,
  } = useRequisitions(user?.id, {
    enabled: !!user?.id,
  });
  // SimpleFIN connections are not requisitions: they come from the connection list, which
  // also polls while a first sync runs.
  const {
    data: connectionsData,
    error: connectionsDataError,
    isError: connectionsFailed,
    isLoading: isLoadingConnections,
    refetch: refetchConnections,
  } = useBankConnections({ enabled: !!user?.id });
  const simplefin = simplefinConnections(connectionsData?.connections);
  const simplefinAvailable = useSimplefinAvailable();
  const requisitions = (requisitionsData?.requisitions ?? []).filter(
    (requisition) => requisition.provider !== "GoCardless" || requisition.accounts.length > 0,
  );
  const [isAddAccountModalOpen, setIsAddAccountModalOpen] = useState(false);
  const [isAddSyncAccountModalOpen, setIsAddSyncAccountModalOpen] =
    useState(false);
  const [isAddOfflineAccountModalOpen, setIsAddOfflineAccountModalOpen] =
    useState(false);
  // A manual account opens on its own page, which offers its first transactions.
  const openCreatedAccount = useOpenCreatedAccount();

  const isLoading = isLoadingRequisitionData || isLoadingConnections;
  const hasNoConnections =
    requisitionsData && connectionsData &&
    requisitions.length === 0 && simplefin.length === 0;
  // With nothing connected yet, the empty state has its own button.
  const canConnectAnotherBank =
    canWrite &&
    enableBankingAvailable &&
    (requisitions.length > 0 || simplefin.length > 0);

  return (
    <div>
      <SettingsSection
        title={t("bank-connections")}
        description={t("bank-connections-description")}
        action={
          canConnectAnotherBank ? (
            <Button
              type="button"
              onClick={() => setIsAddSyncAccountModalOpen(true)}
            >
              <Plus className="size-4" aria-hidden="true" />
              {t("connect-a-bank")}
            </Button>
          ) : null
        }
      >
        <div className="flex flex-col gap-6">
          <LegacyBankMigration onReconnect={() => setIsAddSyncAccountModalOpen(true)} />
          <ExistingAccountOffers />
          {!isLoading && requisitionsFailed && !requisitionsData ? (
            <DataLoadError
              error={requisitionsDataError}
              onRetry={() => void refetchRequisitions()}
            />
          ) : null}
          {!isLoading && connectionsFailed && !connectionsData ? (
            <DataLoadError
              error={connectionsDataError}
              onRetry={() => void refetchConnections()}
            />
          ) : null}
          {isLoading ? (
            <Spinner />
          ) : hasNoConnections ? (
            <div className="flex flex-col items-start gap-2">
              <Text variant="mutedText" className="mt-1 text-sm">
                {t("no-connections")}
              </Text>
              {canWrite ? (
                <Button onClick={() => setIsAddAccountModalOpen(true)}>
                  <Plus className="size-4" aria-hidden="true" />
                  {t("add-account")}
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              {requisitions.length > 0 ? (
                <ConnectionsTable data={requisitions} readOnly={!canWrite} />
              ) : null}
              {simplefin.length > 0 ? (
                <section
                  aria-labelledby="simplefin-connections-title"
                  className="flex flex-col gap-2"
                >
                  <Heading
                    variant="h3"
                    id="simplefin-connections-title"
                    className="text-base"
                  >
                    {t("simplefin.connections-title")}
                  </Heading>
                  <SimplefinConnectionsTable
                    connections={simplefin}
                    readOnly={!canWrite}
                  />
                </section>
              ) : null}
              {simplefinAvailable && canWrite ? (
                <div>
                  <SimplefinConnectButton />
                </div>
              ) : null}
            </>
          )}
        </div>
      </SettingsSection>
      {/* Outside the empty state on purpose: connecting swaps it for the table as soon as the new
          connection is listed, and the dialogs (and the SimpleFIN one's first-sync watch) have to
          outlive that. */}
      <AccountAddModal
        isOpen={isAddAccountModalOpen}
        setOpen={setIsAddAccountModalOpen}
        onAddSyncAccountClick={() => setIsAddSyncAccountModalOpen(true)}
        onAddOfflineAccountClick={() => setIsAddOfflineAccountModalOpen(true)}
        trigger={false}
      />
      <AccountAddSyncModal
        isOpen={isAddSyncAccountModalOpen}
        setOpen={setIsAddSyncAccountModalOpen}
      />
      <AccountAddOfflineModal
        isOpen={isAddOfflineAccountModalOpen}
        closeModal={() => setIsAddOfflineAccountModalOpen(false)}
        onSuccess={openCreatedAccount}
      />
    </div>
  );
}
