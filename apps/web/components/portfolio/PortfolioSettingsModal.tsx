"use client";

import { useTranslations } from "next-intl";
import React, { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import { RadioCardGroup } from "@/components/ui/radio";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/Typography";
import useAccounts from "@/lib/api/account/useAccounts";
import {
  getPortfolioLinkHolderName,
  isPortfolioLinkRefusal,
} from "@/lib/api/errors";
import type {
  Portfolio,
  PortfolioCostBasisMethod,
} from "@/lib/api/portfolio/usePortfolio";
import useUpdatePortfolio from "@/lib/api/portfolio/useUpdatePortfolio";
import {
  draftFromLink,
  linkChanged,
  linkInputFromDraft,
} from "@/lib/portfolio/account-link";

import { PortfolioAccountLinkFields } from "./PortfolioAccountLinkFields";

interface PortfolioSettingsModalProps {
  isOpen: boolean;
  closeModal: () => void;
  portfolio: Portfolio;
  onDelete?: () => Promise<void>;
  deleting?: boolean;
}

const PortfolioSettingsModal: React.FC<PortfolioSettingsModalProps> = ({
  isOpen,
  closeModal,
  portfolio,
  onDelete,
  deleting = false,
}) => {
  const t = useTranslations();
  const updatePortfolio = useUpdatePortfolio();
  const { data: accountsData } = useAccounts();

  const [name, setName] = useState(portfolio.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [description, setDescription] = useState(portfolio.description ?? "");
  const [link, setLink] = useState(draftFromLink(portfolio.accountLink));
  const [costBasisMethod, setCostBasisMethod] =
    useState<PortfolioCostBasisMethod>(portfolio.costBasisMethod ?? "FIFO");
  const [excluded, setExcluded] = useState(portfolio.excluded ?? false);
  const [benchmarkSymbol, setBenchmarkSymbol] = useState(
    portfolio.benchmarkSymbol ?? "",
  );

  // Keep the opening values as the draft's baseline across query refreshes.
  const [syncedFrom, setSyncedFrom] = useState({ isOpen, portfolio });
  if (
    syncedFrom.isOpen !== isOpen ||
    syncedFrom.portfolio.portfolioKey !== portfolio.portfolioKey
  ) {
    setSyncedFrom({ isOpen, portfolio });
    if (isOpen) {
      setConfirmDelete(false);
      setName(portfolio.name);
      setDescription(portfolio.description ?? "");
      setLink(draftFromLink(portfolio.accountLink));
      setCostBasisMethod(portfolio.costBasisMethod ?? "FIFO");
      setExcluded(portfolio.excluded ?? false);
      setBenchmarkSymbol(portfolio.benchmarkSymbol ?? "");
    }
  }

  const methodOptions: Array<{
    hint: string;
    label: string;
    method: PortfolioCostBasisMethod;
  }> = [
    {
      hint: t("cost-basis-fifo-hint"),
      label: t("cost-basis-fifo"),
      method: "FIFO",
    },
    {
      hint: t("cost-basis-average-hint"),
      label: t("cost-basis-average"),
      method: "AVERAGE",
    },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const initial = syncedFrom.portfolio;
    const benchmark = benchmarkSymbol.trim();
    const changes = {
      ...(name !== initial.name ? { name } : {}),
      ...(description !== (initial.description ?? "")
        ? { description: description || null }
        : {}),
      // If the user left a link untouched, leave it alone even after a refresh.
      ...(linkChanged(initial.accountLink, link)
        ? { accountLink: linkInputFromDraft(link) }
        : {}),
      ...((initial.costBasisMethod ?? "FIFO") !== costBasisMethod
        ? { costBasisMethod }
        : {}),
      ...(excluded !== (initial.excluded ?? false) ? { excluded } : {}),
      ...(benchmark !== (initial.benchmarkSymbol ?? "")
        ? { benchmarkSymbol: benchmark || null }
        : {}),
    };
    if (Object.keys(changes).length === 0) {
      closeModal();
      return;
    }

    try {
      await updatePortfolio.mutateAsync({
        portfolioId: portfolio.portfolioKey,
        ...changes,
      });
      toast.success(t("toast-changes-saved"));
      closeModal();
    } catch (error) {
      const holder = getPortfolioLinkHolderName(error);
      toast.error(
        holder
          ? t("portfolioAccountLink.already-linked-by", { name: holder })
          : isPortfolioLinkRefusal(error)
            ? t("portfolioAccountLink.managed-by-partner")
            : t("server-error"),
      );
    }
  };

  const handleDelete = async () => {
    try {
      await onDelete?.();
      setConfirmDelete(false);
      closeModal();
    } catch {
      toast.error(t("server-error"));
    }
  };

  return (
    <DrawerDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) closeModal();
      }}
      title={t("portfolio-settings")}
    >
      <AlertDialog
        open={isOpen && confirmDelete}
        onOpenChange={deleting ? undefined : setConfirmDelete}
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="portfolio-name">{t("name")}</Label>
            <Input
              id="portfolio-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="portfolio-description">{t("description")}</Label>
            <Input
              id="portfolio-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="portfolio-benchmark">
              {t("portfolio-benchmark-symbol")}
            </Label>
            <Input
              id="portfolio-benchmark"
              value={benchmarkSymbol}
              maxLength={20}
              autoCapitalize="characters"
              autoCorrect="off"
              aria-describedby="portfolio-benchmark-hint"
              onChange={(e) => setBenchmarkSymbol(e.target.value)}
            />
            <Text
              id="portfolio-benchmark-hint"
              variant="smallText"
              className="text-muted-foreground"
            >
              {t("portfolio-benchmark-symbol-hint")}
            </Text>
          </div>

          <PortfolioAccountLinkFields
            accounts={accountsData?.accounts ?? []}
            value={link}
            onChange={setLink}
          />

          <div className="flex items-start gap-3">
            <Switch
              id="portfolio-excluded"
              checked={excluded}
              onCheckedChange={setExcluded}
              aria-describedby="portfolio-excluded-hint"
            />
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="portfolio-excluded">
                {t("portfolio-excluded")}
              </Label>
              <Text
                id="portfolio-excluded-hint"
                variant="smallText"
                className="text-muted-foreground"
              >
                {t("portfolio-excluded-hint")}
              </Text>
            </div>
          </div>

          <RadioCardGroup
            name="cost-basis-method"
            legend={t("cost-basis-method")}
            value={costBasisMethod}
            onChange={setCostBasisMethod}
            options={methodOptions.map((option) => ({
              value: option.method,
              label: option.label,
              description: option.hint,
            }))}
            footer={
              <Text variant="smallText" className="text-muted-foreground">
                {t("cost-basis-method-hint")}
              </Text>
            }
          />

          <div className="flex justify-end gap-2 pt-2">
            {onDelete && (
              <AlertDialogTrigger asChild>
                <Button
                  className="mr-auto"
                  type="button"
                  variant="outline"
                  disabled={deleting || updatePortfolio.isPending}
                >
                  {t("delete-portfolio")}
                </Button>
              </AlertDialogTrigger>
            )}
            <Button type="button" variant="outline" onClick={closeModal}>
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={updatePortfolio.isPending || deleting}
            >
              {t("save")}
            </Button>
          </div>
        </form>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("delete-portfolio-confirm", { name: portfolio.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("delete-portfolio-description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              {t("cancel")}
            </AlertDialogCancel>
            <Button
              variant="destructive"
              loading={deleting}
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              {t("delete-portfolio")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DrawerDialog>
  );
};

export default PortfolioSettingsModal;
