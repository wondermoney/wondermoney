"use client";

import { Ellipsis, type LucideIcon, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";

type PageAction = {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
};

/** Accounts and portfolios use the same six periods for their charts. */
export function useTimeframeOptions() {
  const t = useTranslations();
  return [
    { label: t("timeframe-1m"), value: "1M" },
    { label: t("timeframe-3m"), value: "3M" },
    { label: t("timeframe-6m"), value: "6M" },
    { label: t("timeframe-ytd"), value: "YTD" },
    { label: t("timeframe-1y"), value: "1Y" },
    { label: t("timeframe-all"), value: "ALL" },
  ] as const;
}

type Periods = ReturnType<typeof useTimeframeOptions>;

interface PageActionsMenuProps {
  actions: (PageAction | null)[];
  loading?: boolean;
  timeframe?: {
    options: Periods;
    value: Periods[number]["value"];
    onChange: (value: Periods[number]["value"]) => void;
  };
}

/** Secondary tools share one overflow trigger beside the page's named action. */
export function PageActionsMenu({
  actions: options,
  timeframe,
  loading,
}: PageActionsMenuProps) {
  const t = useTranslations();
  const pending = useRef<(() => void) | null>(null);
  const actions = options.filter((action) => action !== null);
  if (!actions.length && !timeframe) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="text-muted-foreground size-11 shrink-0 lg:size-10"
          loading={loading}
          data-testid="page-actions"
          aria-label={t("actions")}
          title={t("actions")}
        >
          {!loading && <Ellipsis aria-hidden />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={16}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[calc(100vw-2rem)] min-w-48 overflow-y-auto"
        onCloseAutoFocus={() => {
          // Wait for Radix to release the menu's focus trap before mounting a dialog.
          const open = pending.current;
          pending.current = null;
          open?.();
        }}
      >
        {actions.map(
          ({ label, icon: Icon, onSelect, disabled, destructive }) => (
            <DropdownMenuItem
              key={label}
              disabled={disabled}
              className={
                destructive
                  ? "text-destructive-text focus:text-destructive-text gap-2"
                  : "gap-2"
              }
              onSelect={() => {
                pending.current = onSelect;
              }}
            >
              <Icon className="icon-control shrink-0" aria-hidden />
              {label}
            </DropdownMenuItem>
          ),
        )}
        {timeframe && (
          <>
            {actions.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{t("timeframe")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              aria-label={t("timeframe")}
              value={timeframe.value}
            >
              {timeframe.options.map(({ label, value }) => (
                <DropdownMenuRadioItem
                  key={value}
                  value={value}
                  onSelect={() => timeframe.onChange(value)}
                >
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Both import dialogs need storage. Wait for the instance before offering either handoff. */
export function useImportTransactionsAction(
  onImport: () => void,
): PageAction | null {
  const t = useTranslations();
  const available = useConfirmedFeature((features) => features.fileStorage);
  return available
    ? { icon: Upload, label: t("import-transactions"), onSelect: onImport }
    : null;
}

/** Both account and investment ledgers keep Import beside their Add action. */
export function ImportTransactionsMenu({ onImport }: { onImport: () => void }) {
  const action = useImportTransactionsAction(onImport);
  return <PageActionsMenu actions={[action]} />;
}
