"use client";

import { useState } from "react";

import AccountAddModal from "@/components/account/AccountCreateModal";
import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import AccountAddSyncModal from "@/components/account/AccountCreateSyncModal";
import AccountsTransactionsEmptyState from "@/components/account/AccountsTransactionsEmptyState";
import TransactionReviewInbox from "@/components/account/TransactionReviewInbox";
import { Spinner } from "@/components/ui/Spinner";
import { readOnlyAccountKeys } from "@/lib/account/account-access";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import type { GetAccountsResponse } from "@/lib/api/account/useAccounts";
import useAccounts from "@/lib/api/account/useAccounts";
import {
  type GetTransactionsResponse,
  useInfiniteTransactions,
} from "@/lib/api/account/useTransactions";
import type { GetConfigsResponse } from "@/lib/api/configs/useConfigs";
import useConfigs from "@/lib/api/configs/useConfigs";
import { serverSeed } from "@/lib/query/server-seed";

const REVIEW_FILTER = { unreviewedOnly: true, excludeTransfers: true };

interface ReviewTransactionsClientProps {
  serverRenderedAt: number;
  initialAccountsData: GetAccountsResponse;
  initialTransactionsData: GetTransactionsResponse;
  initialConfigsData: GetConfigsResponse;
}

export default function ReviewTransactionsClient({
  serverRenderedAt,
  initialAccountsData,
  initialTransactionsData,
  initialConfigsData,
}: ReviewTransactionsClientProps) {
  const [accountAddModalIsOpen, setAccountAddModalIsOpen] = useState(false);
  const [accountAddSyncModalIsOpen, setAccountAddSyncModalIsOpen] =
    useState(false);
  const [accountAddOfflineModalIsOpen, setAccountAddOfflineModalIsOpen] =
    useState(false);
  const onAddSyncAccountClick = () => {
    setAccountAddModalIsOpen(false);
    setAccountAddSyncModalIsOpen(true);
  };
  const closeAccountAddSyncModal = () => {
    setAccountAddSyncModalIsOpen(false);
  };
  const onAddOfflineAccountClick = () => {
    setAccountAddModalIsOpen(false);
    setAccountAddOfflineModalIsOpen(true);
  };
  const closeAccountAddOfflineModal = () => {
    setAccountAddOfflineModalIsOpen(false);
  };
  // The new account opens on its own page, which offers its first transactions.
  const openCreatedAccount = useOpenCreatedAccount();

  const { data: accountsData, isLoading: isLoadingAccountsData } = useAccounts(
    serverSeed(initialAccountsData, serverRenderedAt),
  );

  // The API answers a page at a time (100 rows); the inbox counts from its `total`
  // and loads the next page on request.
  const {
    data: transactionsData,
    isLoading: isLoadingTransactions,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteTransactions(REVIEW_FILTER, {
    enabled: !!accountsData?.accounts && accountsData.accounts.length > 0,
    ...serverSeed(initialTransactionsData, serverRenderedAt),
  });

  const { data: configsData, isLoading: isLoadingConfigs } = useConfigs(
    serverSeed(initialConfigsData, serverRenderedAt),
  );

  const noAccounts =
    !isLoadingAccountsData &&
    accountsData?.accounts &&
    accountsData.accounts.length === 0;

  if (isLoadingAccountsData || isLoadingConfigs) {
    return <Spinner />;
  }

  // Before the transactions: with no accounts their query never runs.
  if (noAccounts) {
    return (
      <>
        <AccountsTransactionsEmptyState
          noAccounts
          onAddAccount={() => setAccountAddModalIsOpen(true)}
          onAddTransaction={() => undefined}
        />
        <AccountAddModal
          isOpen={accountAddModalIsOpen}
          setOpen={setAccountAddModalIsOpen}
          onAddSyncAccountClick={onAddSyncAccountClick}
          onAddOfflineAccountClick={onAddOfflineAccountClick}
          trigger={false}
        />
        <AccountAddSyncModal
          isOpen={accountAddSyncModalIsOpen}
          setOpen={closeAccountAddSyncModal}
        />
        <AccountAddOfflineModal
          isOpen={accountAddOfflineModalIsOpen}
          closeModal={closeAccountAddOfflineModal}
          onSuccess={openCreatedAccount}
        />
      </>
    );
  }

  if (isLoadingTransactions || !transactionsData) {
    return <Spinner />;
  }

  // Reviewing is categorising and approving, which a view-only account's rows do not allow.
  const viewOnlyAccountKeys = readOnlyAccountKeys(accountsData?.accounts);
  const reviewable = transactionsData.transactions.filter(
    (transaction) =>
      !viewOnlyAccountKeys.has(transaction.accountKey.accountKey),
  );

  return (
    <TransactionReviewInbox
      categories={configsData?.categories ?? []}
      transactions={reviewable}
      hasMore={hasNextPage}
      isLoadingMore={isFetchingNextPage}
      onLoadMore={() => fetchNextPage()}
      serverTotal={transactionsData.total}
    />
  );
}
