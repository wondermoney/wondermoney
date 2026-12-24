"use client";

import { Plus, Upload, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import AssetKinds from "@/components/manual-asset/AssetKinds";
import CryptoWalletFormDrawer from "@/components/manual-asset/CryptoWalletFormDrawer";
import ManualAssetFormDrawer from "@/components/manual-asset/ManualAssetFormDrawer";
import { ManualAssetImportFlow } from "@/components/manual-asset/ManualAssetImportFlow";
import ManualAssetsTable from "@/components/manual-asset/ManualAssetsTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import DataLoadError from "@/components/ui/DataLoadError";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { useRouter } from "@/i18n/navigation";
import { useCryptoWalletChains } from "@/lib/api/instance/useInstance";
import useManualAssets from "@/lib/api/manual-asset/useManualAssets";
import { splitAssets, valueByKind } from "@/lib/manual-assets/asset-view";

import AssetsSkeleton from "./loading";

export default function AssetsClient() {
  const t = useTranslations("assets");
  const locale = useLocale();
  const router = useRouter();
  const { data, isPending, error, refetch } = useManualAssets();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  // Offered only once the server has said which chains it can read.
  const walletChains = useCryptoWalletChains();

  const { active, archived } = useMemo(
    () => splitAssets(data?.assets ?? []),
    [data],
  );

  const kinds = useMemo(() => valueByKind(active), [active]);

  if (isPending) return <AssetsSkeleton />;

  if (error) {
    return <DataLoadError error={error} onRetry={() => void refetch()} />;
  }

  const { summary } = data;
  const openAsset = (manualAssetKey: number) =>
    router.push(`/assets/${manualAssetKey}`);
  const drawer = (
    <>
      <ManualAssetFormDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        userCurrency={summary.currencyCode}
        onCreated={(asset) => openAsset(asset.manualAssetKey)}
      />
      {walletChains.length > 0 && (
        <CryptoWalletFormDrawer
          open={walletOpen}
          onOpenChange={setWalletOpen}
          chains={walletChains}
          onCreated={(asset) => openAsset(asset.manualAssetKey)}
        />
      )}
      {importOpen ? (
        <DrawerDialog
          open
          onOpenChange={setImportOpen}
          trigger={null}
          title={t("import.title")}
          contentClassName="max-w-3xl"
          visuallyHiddenHeader
        >
          <ManualAssetImportFlow onClose={() => setImportOpen(false)} />
        </DrawerDialog>
      ) : null}
    </>
  );
  const importButton = (
    <Button variant="secondary" onClick={() => setImportOpen(true)}>
      <Upload className="mr-2 size-4" />
      {t("actions.import")}
    </Button>
  );
  const walletButton =
    walletChains.length > 0 ? (
      <Button variant="secondary" onClick={() => setWalletOpen(true)}>
        <Wallet className="mr-2 size-4" />
        {t("wallet.actions.add")}
      </Button>
    ) : null;

  if (data.assets.length === 0) {
    return (
      <Card className="border-border p-6">
        <div className="space-y-4">
          <div className="space-y-1">
            <h1 className="text-foreground text-xl font-semibold tracking-tight">
              {t("empty.title")}
            </h1>
            <p className="text-muted-foreground max-w-2xl text-sm">
              {t("empty.description")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDrawerOpen(true)}>
              <Plus className="mr-2 size-4" />
              {t("actions.add")}
            </Button>
            {walletButton}
            {importButton}
          </div>
        </div>
        {drawer}
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-6">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <h1 className="text-foreground text-base font-medium">
            {t("page.title")}
          </h1>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <ToolbarAction
              variant="outline"
              label={t("actions.import")}
              icon={<Upload className="size-4" aria-hidden="true" />}
              onClick={() => setImportOpen(true)}
            />
            {walletChains.length > 0 ? (
              <ToolbarAction
                variant="outline"
                label={t("wallet.actions.add")}
                icon={<Wallet className="size-4" aria-hidden="true" />}
                onClick={() => setWalletOpen(true)}
              />
            ) : null}
            <ToolbarAction
              label={t("actions.add")}
              icon={<Plus className="size-4" aria-hidden="true" />}
              onClick={() => setDrawerOpen(true)}
            />
          </div>
        </div>

        <PageLead
          figure={
            <LeadFigure
              value={summary.totalValue}
              currency={summary.currencyCode}
            />
          }
          stats={
            <LeadStat label={t("summary.count")}>
              <span>{active.length}</span>
            </LeadStat>
          }
          aside={
            kinds.length > 1 ? (
              <AssetKinds kinds={kinds} currency={summary.currencyCode} />
            ) : null
          }
        >
          <p className="text-muted-foreground text-sm">{t("summary.total")}</p>
          {/* A partial total never reads as a whole one. */}
          {!summary.isComplete && (
            <p role="note" className="text-muted-foreground text-sm">
              {t("summary.unconverted", {
                count: summary.unconvertedAssets,
                currencies: new Intl.ListFormat(locale, {
                  style: "long",
                  type: "conjunction",
                }).format(summary.unconvertedCurrencies),
              })}
            </p>
          )}
        </PageLead>
      </div>

      {active.length > 0 && (
        <ManualAssetsTable
          assets={active}
          userCurrency={summary.currencyCode}
          onRowClick={openAsset}
        />
      )}

      {archived.length > 0 && (
        <Section
          id="archived-assets-heading"
          title={t("table.archivedTitle")}
          aside={t("table.archivedDescription")}
        >
          <ManualAssetsTable
            assets={archived}
            userCurrency={summary.currencyCode}
            onRowClick={openAsset}
          />
        </Section>
      )}
      {drawer}
    </div>
  );
}
