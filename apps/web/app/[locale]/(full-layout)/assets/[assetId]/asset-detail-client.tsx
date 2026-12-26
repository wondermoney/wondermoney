"use client";

import {
  Archive,
  ArrowLeft,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";

import ConfirmAssetAction from "@/components/manual-asset/ConfirmAssetAction";
import CryptoWalletSection from "@/components/manual-asset/CryptoWalletSection";
import ManualAssetFormDrawer from "@/components/manual-asset/ManualAssetFormDrawer";
import ManualAssetValueChart from "@/components/manual-asset/ManualAssetValueChart";
import ValuationDrawer from "@/components/manual-asset/ValuationDrawer";
import { Amount } from "@/components/ui/Amount";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DateBlock } from "@/components/ui/DateBlock";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { LeadStat, PageLeadSkeleton } from "@/components/ui/PageLead";
import { RowsSkeleton, Section, SectionRow } from "@/components/ui/RuledSection";
import { Link, useRouter } from "@/i18n/navigation";
import {
  API_ERROR_CODE,
  getApiErrorCode,
  getApiErrorMessage,
  isDemoReadOnlyError,
} from "@/lib/api/errors";
import { useCryptoWalletChains } from "@/lib/api/instance/useInstance";
import type {
  ManualAsset,
  ManualAssetValuation,
} from "@/lib/api/manual-asset/types";
import { useSyncCryptoWallet } from "@/lib/api/manual-asset/useCryptoWalletMutations";
import useManualAsset from "@/lib/api/manual-asset/useManualAsset";
import {
  useDeleteManualAsset,
  useDeleteValuation,
  useUpdateManualAsset,
} from "@/lib/api/manual-asset/useManualAssetMutations";
import {
  calendarDay,
  changeSincePurchase,
  isEstimated,
} from "@/lib/manual-assets/asset-view";
import {
  isCryptoWallet,
  walletErrorKey,
} from "@/lib/manual-assets/crypto-wallet";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="border-border flex justify-between gap-6 border-b py-2 text-sm">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/**
 * What the asset is worth less what is still owed on the reader's loans secured
 * against it. Debt in another currency counts only once converted: with a loan the
 * API has no rate for, there is no total and no equity, and the page says why
 * rather than adding amounts in different currencies.
 */
function AssetEquity({ asset }: { asset: ManualAsset }) {
  const t = useTranslations("assets");
  const { linkedDebt, equity } = asset;

  return (
    <Section id="asset-equity-heading" title={t("detail.equity.title")}>
      <dl>
        <Fact label={t("detail.equity.value")}>
          <Amount
            value={asset.value}
            currency={asset.currency}
            className="font-mono"
          />
        </Fact>
        <Fact label={t("detail.equity.linkedDebt")}>
          <Amount
            value={linkedDebt}
            currency={asset.currency}
            className="font-mono"
          />
        </Fact>
        <Fact label={t("detail.equity.equity")}>
          {/* Only a negative equity is exceptional; its minus sign and the
              note below carry it as well as the colour. */}
          <Amount
            value={equity}
            currency={asset.currency}
            tone="threshold"
            className="font-mono font-semibold"
          />
        </Fact>
      </dl>
      {linkedDebt === null ? (
        <p role="note" className="text-muted-foreground mt-3 text-sm">
          {t("detail.equity.noRate", {
            currencies: asset.unconvertedLoanCurrencies.join(", "),
            currency: asset.currency,
          })}
        </p>
      ) : asset.value === null ? (
        <p role="note" className="text-muted-foreground mt-3 text-sm">
          {t("detail.equity.archived")}
        </p>
      ) : equity !== null && equity < 0 ? (
        <p role="note" className="text-muted-foreground mt-3 text-sm">
          {t("detail.equity.underwater")}
        </p>
      ) : null}

      <h3 className="text-foreground mt-6 text-sm font-medium">
        {t("detail.equity.loans")}
      </h3>
      <dl>
        {asset.linkedLoans.map((loan) => (
          <Fact
            key={loan.loanKey}
            label={
              <Link
                href={`/loans/${loan.loanKey}`}
                className="text-primary font-medium underline-offset-4 hover:underline focus-visible:underline"
              >
                {loan.name}
              </Link>
            }
          >
            <span className="flex flex-col items-end">
              <Amount
                value={loan.outstandingPrincipal}
                currency={loan.currency}
                className="font-mono"
              />
              {loan.currency !== asset.currency &&
              loan.outstandingPrincipalInAssetCurrency !== null ? (
                <span className="text-muted-foreground text-xs">
                  {t.rich("detail.equity.converted", {
                    amount: () => (
                      <Amount
                        value={loan.outstandingPrincipalInAssetCurrency}
                        currency={asset.currency}
                        className="font-mono"
                      />
                    ),
                  })}
                </span>
              ) : null}
            </span>
          </Fact>
        ))}
      </dl>
    </Section>
  );
}

/** How often, and for how long after "Sync now", a wallet's page looks for new balances. */
const SYNC_POLL_MS = 5_000;
const SYNC_WATCH_MS = 120_000;

export default function AssetDetailClient({ assetId }: { assetId: string }) {
  const t = useTranslations("assets");
  const tCommon = useTranslations();
  const router = useRouter();
  const formatShortDate = useFormatShortDate();
  const formatPercentage = useFormatPercentage();
  // A wallet reads its balances in the background: while an address waits for
  // its first read, or just after "Sync now", look again every few seconds.
  const [syncRequestedAt, setSyncRequestedAt] = useState<number | null>(null);
  const { data, isPending, isError } = useManualAsset(assetId, {
    refetchInterval: (query) => {
      const wallet = query.state.data?.wallet;
      if (!wallet) return false;
      const waiting =
        wallet.addresses.some((address) => address.status === "pending") ||
        (syncRequestedAt !== null &&
          Date.now() - syncRequestedAt < SYNC_WATCH_MS);
      return waiting ? SYNC_POLL_MS : false;
    },
  });
  const walletChains = useCryptoWalletChains();
  const syncMutation = useSyncCryptoWallet();
  const updateMutation = useUpdateManualAsset();
  const deleteMutation = useDeleteManualAsset();
  const deleteValuationMutation = useDeleteValuation();
  const [editOpen, setEditOpen] = useState(false);
  const [valuationOpen, setValuationOpen] = useState(false);
  const [editingValuation, setEditingValuation] =
    useState<ManualAssetValuation | null>(null);
  // The action waiting for the reader to confirm it, if any.
  const [pending, setPending] = useState<
    | { action: "archive" }
    | { action: "delete" }
    | { action: "removeValuation"; valuation: ManualAssetValuation }
    | null
  >(null);

  if (isPending)
    return (
      <div className="flex flex-col gap-8">
        <p role="status" className="sr-only">
          {t("detail.loading")}
        </p>
        <PageLeadSkeleton />
        <RowsSkeleton />
      </div>
    );
  if (isError || !data)
    return (
      <Card>
        <CardContent className="p-6">
          <div className="space-y-3">
            <h1 className="text-lg font-semibold">
              {t("detail.errors.loadFailed")}
            </h1>
            <p className="text-muted-foreground text-sm">
              {t("detail.errors.loadFailedBody")}
            </p>
            <Button variant="secondary" onClick={() => router.push("/assets")}>
              <ArrowLeft className="mr-2 size-4" />
              {t("actions.back")}
            </Button>
          </div>
        </CardContent>
      </Card>
    );

  const { asset, valuations, history } = data;
  const wallet = data.wallet ?? null;
  // A wallet's value comes from its balances: no valuation is typed or edited.
  const isWallet = isCryptoWallet(asset);
  const day = (iso: string) =>
    formatShortDate(calendarDay(iso), { alwaysShowYear: true });
  const change = changeSincePurchase(asset);
  const growthRate = asset.growthRule
    ? formatPercentage(asset.growthRule.annualRatePercent / 100, {
        maximumFractionDigits: 2,
        signDisplay: "exceptZero",
      })
    : null;

  const fail = (error: unknown) => {
    if (isDemoReadOnlyError(error)) {
      toast.error(tCommon("demo-read-only-title"), {
        description: tCommon("demo-read-only-description"),
        duration: 9000,
      });
      return;
    }
    const walletKey = walletErrorKey(error);
    toast.error(
      getApiErrorCode(error) === API_ERROR_CODE.MANUAL_ASSET_LAST_VALUATION
        ? t("detail.valuations.lastOne")
        : walletKey
          ? t(`wallet.errors.${walletKey}`)
          : (getApiErrorMessage(error) ?? tCommon("server-error")),
    );
  };

  const syncNow = async () => {
    try {
      await syncMutation.mutateAsync(asset.manualAssetKey);
      setSyncRequestedAt(Date.now());
      toast.success(t("wallet.syncQueued"));
    } catch (error) {
      fail(error);
    }
  };

  const setArchived = async (archived: boolean) => {
    try {
      await updateMutation.mutateAsync({
        manualAssetId: asset.manualAssetKey,
        payload: { archived },
      });
    } catch (error) {
      fail(error);
    }
  };

  const deleteAsset = async () => {
    try {
      await deleteMutation.mutateAsync(asset.manualAssetKey);
      router.push("/assets");
    } catch (error) {
      fail(error);
    }
  };

  const removeValuation = async (valuation: ManualAssetValuation) => {
    try {
      await deleteValuationMutation.mutateAsync({
        manualAssetId: asset.manualAssetKey,
        valuationId: valuation.manualAssetValuationKey,
      });
    } catch (error) {
      fail(error);
    }
  };

  const openValuation = (valuation: ManualAssetValuation | null) => {
    setEditingValuation(valuation);
    setValuationOpen(true);
  };
  const inOtherCurrency = asset.currency !== asset.userCurrency;

  return (
    <div className="flex flex-col gap-10 lg:gap-12">
      <ObjectHeader
        backHref="/assets"
        backLabel={t("actions.back")}
        title={asset.name}
        subtitle={t(`kinds.${asset.kind}`)}
        badges={
          <>
            {asset.isPrivate && (
              <Badge variant="muted">{t("table.private")}</Badge>
            )}
            {asset.archivedAt && (
              <Badge variant="muted">
                {t("detail.archivedOn", {
                  date: formatShortDate(asset.archivedAt, {
                    alwaysShowYear: true,
                  }),
                })}
              </Badge>
            )}
          </>
        }
        // An archived asset has no value today; its header shows what it was last worth.
        value={
          asset.archived ? (asset.lastValuation?.value ?? null) : asset.value
        }
        currency={asset.currency}
        valueLabel={
          asset.archived ? t("table.lastValued") : t("detail.valueLabel")
        }
        {...(inOtherCurrency && asset.valueInUserCurrency !== null
          ? {
              secondaryValue: asset.valueInUserCurrency,
              secondaryCurrency: asset.userCurrency,
            }
          : {})}
        actions={
          <>
            {!asset.archived && !isWallet && (
              <Button onClick={() => openValuation(null)}>
                <RefreshCw className="size-4" />
                {t("actions.updateValue")}
              </Button>
            )}
            {!asset.archived && isWallet && (
              <Button
                onClick={() => void syncNow()}
                loading={syncMutation.isPending}
              >
                <RefreshCw className="size-4" />
                {t("wallet.actions.syncNow")}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setEditOpen(true)}>
              <Pencil className="size-4" />
              {t("actions.edit")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("detail.valuations.actions")}
                  loading={updateMutation.isPending || deleteMutation.isPending}
                >
                  <MoreHorizontal className="size-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() =>
                    // Bringing an asset back needs no confirmation; archiving does.
                    asset.archived
                      ? void setArchived(false)
                      : setPending({ action: "archive" })
                  }
                >
                  <Archive className="mr-2 size-4" aria-hidden="true" />
                  {asset.archived
                    ? t("actions.unarchive")
                    : t("actions.archive")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive-text focus:text-destructive-text"
                  onSelect={() => setPending({ action: "delete" })}
                >
                  <Trash2 className="mr-2 size-4" aria-hidden="true" />
                  {t("actions.delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        note={
          <>
        {!asset.archived && isEstimated(asset) && asset.lastValuation ? (
          <p className="text-muted-foreground text-sm">
            {t("detail.estimated", { date: day(asset.lastValuation.date) })}
          </p>
        ) : null}
        {isWallet && !asset.archived && asset.value === null ? (
          <p className="text-muted-foreground text-sm">
            {t("wallet.detail.noValueYet")}
          </p>
        ) : null}
        {isWallet && wallet?.lastSyncedAt ? (
          <p className="text-muted-foreground text-sm">
            {t("wallet.detail.lastSynced", {
              date: formatShortDate(wallet.lastSyncedAt, {
                alwaysShowYear: true,
                withTime: true,
              }),
            })}
          </p>
        ) : null}
        {!asset.archived &&
        inOtherCurrency &&
        asset.value !== null &&
        asset.valueInUserCurrency === null ? (
          <p role="note" className="text-muted-foreground text-sm">
            {t("summary.unconverted", {
              count: 1,
              currencies: asset.currency,
            })}
          </p>
        ) : null}
          </>
        }
        stats={
          change ? (
            <LeadStat label={t("detail.facts.changeSincePurchase")}>
              <Amount
                value={change.amount}
                currency={asset.currency}
                tone="delta"
                signed
              />
              {change.percent !== null && (
                <span className="text-muted-foreground ml-2 text-sm">
                  {formatPercentage(change.percent, {
                    maximumFractionDigits: 1,
                    signDisplay: "exceptZero",
                  })}
                </span>
              )}
            </LeadStat>
          ) : undefined
        }
        aside={
          history.length > 1 ? (
            <section aria-label={t("detail.history.title")}>
              <ManualAssetValueChart
                history={history}
                currency={asset.currency}
                stepped={asset.growthRule === null}
              />
            </section>
          ) : undefined
        }
      />

      {isWallet && wallet && (
        <CryptoWalletSection
          asset={asset}
          wallet={wallet}
          chains={walletChains}
        />
      )}

      {asset.linkedLoans.length > 0 && <AssetEquity asset={asset} />}

      <SectionRow>
        <Section
          id="asset-valuations-heading"
          title={t("detail.valuations.title")}
        >
          <ul className="divide-border divide-y">
            {valuations.map((valuation, index) => {
              const previous = valuations[index + 1];
              const canEdit = !isWallet;
              const canRemove = valuations.length > 1;
              return (
                <li
                  key={valuation.manualAssetValuationKey}
                  className="flex items-center gap-3 py-3 first:pt-0"
                >
                  <DateBlock date={calendarDay(valuation.date)} withYear />
                  <p className="text-foreground min-w-0 flex-1 truncate text-sm">
                    {valuation.note ?? ""}
                  </p>
                  <div className="flex shrink-0 flex-col items-end">
                    <Amount
                      value={valuation.value}
                      currency={asset.currency}
                      className="font-mono text-sm"
                    />
                    {previous && previous.value !== valuation.value ? (
                      <Amount
                        value={valuation.value - previous.value}
                        currency={asset.currency}
                        signed
                        className="text-muted-foreground font-mono text-xs"
                      />
                    ) : null}
                  </div>
                  {canEdit || canRemove ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${t("detail.valuations.actions")}, ${day(valuation.date)}`}
                        >
                          <MoreHorizontal
                            className="size-4"
                            aria-hidden="true"
                          />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canEdit && (
                          <DropdownMenuItem
                            onSelect={() => openValuation(valuation)}
                          >
                            {t("detail.valuations.edit")}
                          </DropdownMenuItem>
                        )}
                        {canRemove && (
                          <DropdownMenuItem
                            className="text-destructive-text focus:text-destructive-text"
                            onSelect={() =>
                              setPending({
                                action: "removeValuation",
                                valuation,
                              })
                            }
                          >
                            {t("detail.valuations.remove")}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {isWallet && valuations.length === 0 ? (
            <p className="text-muted-foreground mt-3 text-sm">
              {t("wallet.detail.noValuations")}
            </p>
          ) : null}
        </Section>

        <Section id="asset-facts-heading" title={t("detail.facts.title")}>
          <dl>
            <Fact label={t("detail.facts.kind")}>
              {t(`kinds.${asset.kind}`)}
            </Fact>
            {asset.purchasePrice !== null || asset.purchaseDate !== null ? (
              <Fact label={t("detail.facts.purchased")}>
                {asset.purchasePrice !== null && asset.purchaseDate !== null ? (
                  t.rich("detail.facts.purchasedOn", {
                    date: day(asset.purchaseDate),
                    amount: () => (
                      <Amount
                        value={asset.purchasePrice}
                        currency={asset.currency}
                        className="font-mono"
                      />
                    ),
                  })
                ) : asset.purchasePrice !== null ? (
                  <Amount
                    value={asset.purchasePrice}
                    currency={asset.currency}
                    className="font-mono"
                  />
                ) : asset.purchaseDate !== null ? (
                  day(asset.purchaseDate)
                ) : null}
              </Fact>
            ) : null}
            {asset.growthRule && growthRate && (
              <Fact label={t("detail.facts.growth")}>
                <span className="font-mono">
                  {asset.growthRule.startDate
                    ? t("detail.facts.growthFrom", {
                        rate: growthRate,
                        date: day(asset.growthRule.startDate),
                      })
                    : growthRate}
                </span>
              </Fact>
            )}
            <Fact label={t("detail.facts.visibility")}>
              {asset.isPrivate
                ? t("detail.facts.private")
                : t("detail.facts.shared")}
            </Fact>
            {!asset.isOwner && asset.ownerFirstName && (
              <Fact label={t("detail.facts.owner")}>
                {asset.ownerFirstName}
              </Fact>
            )}
          </dl>
          {asset.notes && (
            <div className="mt-4 text-sm">
              <div className="text-muted-foreground mb-1">
                {t("detail.facts.notes")}
              </div>
              <p className="whitespace-pre-wrap">{asset.notes}</p>
            </div>
          )}
        </Section>
      </SectionRow>

      <ConfirmAssetAction
        title={
          pending === null
            ? null
            : pending.action === "archive"
              ? t("detail.archiveTitle")
              : pending.action === "delete"
                ? t("detail.deleteTitle")
                : t("detail.valuations.removeTitle")
        }
        description={
          pending?.action === "archive"
            ? t("detail.archiveConfirm")
            : pending?.action === "delete"
              ? t("detail.deleteConfirm")
              : t("detail.valuations.removeConfirm")
        }
        confirmLabel={
          pending?.action === "archive"
            ? t("actions.archive")
            : pending?.action === "delete"
              ? t("actions.delete")
              : t("detail.valuations.remove")
        }
        destructive={pending?.action !== "archive"}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const confirmed = pending;
          setPending(null);
          if (confirmed?.action === "archive") void setArchived(true);
          else if (confirmed?.action === "delete") void deleteAsset();
          else if (confirmed?.action === "removeValuation")
            void removeValuation(confirmed.valuation);
        }}
      />
      <ManualAssetFormDrawer
        open={editOpen}
        onOpenChange={setEditOpen}
        asset={asset}
      />
      {!isWallet && (
        <ValuationDrawer
          open={valuationOpen}
          onOpenChange={(open) => {
            setValuationOpen(open);
            if (!open) setEditingValuation(null);
          }}
          asset={asset}
          valuation={editingValuation}
        />
      )}
    </div>
  );
}
