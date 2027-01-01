"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { forwardRef, type InputHTMLAttributes, useState } from "react";

import {
  describeListing,
  getTickerAutocompleteItemKey,
  type TickerAutocompleteItem,
  useTickerAutocomplete,
} from "@/lib/hooks/use-ticker-autocomplete";
import { cn } from "@/lib/utils";
import { getFinancialAssetLogo } from "@/lib/utils/financialAssetLogo";

import { Input } from "./input";
import { Text } from "./Typography";

interface ItemProps {
  hit: TickerAutocompleteItem;
  onTickerSelected: (ticker: string, listing: TickerAutocompleteItem) => void;
  variant?: "default" | "compact";
}

interface PanelProps {
  children: React.ReactNode;
}

const Panel = forwardRef<HTMLDivElement, PanelProps>(({ children }, ref) => {
  return (
    <div
      className={cn(
        "bg-popover text-popover-foreground absolute z-50 mt-1 max-h-96 min-w-[8rem] overflow-y-auto rounded-md border shadow-lg",
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
        "w-full",
      )}
      ref={ref}
    >
      <div className="p-1">{children}</div>
    </div>
  );
});
Panel.displayName = "Panel";

const Item: React.FC<ItemProps> = ({ hit, onTickerSelected }) => {
  const [ticketImgSrc, setTicketImgSrc] = useState(
    getFinancialAssetLogo(hit.symbol),
  );
  return (
    <div
      className={cn(
        "focus-visible:bg-accent focus-visible:text-accent-foreground hover:bg-accent hover:text-accent-foreground relative flex min-h-11 w-full cursor-default items-center rounded-sm sm:min-h-9 px-2 py-2 text-sm outline-hidden select-none",
      )}
      onClick={() => onTickerSelected(hit.symbol, hit)}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Image
          src={ticketImgSrc}
          height={16}
          width={16}
          alt=""
          className="shrink-0 rounded"
          onError={() => setTicketImgSrc("/chart-candlestick.svg")}
        />
        <Text variant="smallText" className="shrink-0 text-xs font-medium">
          {hit.symbol}
        </Text>
        <Text
          variant="smallText"
          className="text-muted-foreground truncate text-xs capitalize"
        >
          {hit.name.toLocaleLowerCase()}
        </Text>
        <Text
          variant="smallText"
          className="text-muted-foreground shrink-0 text-xs"
        >
          {describeListing({ ...hit, name: "" })}
        </Text>
      </div>
    </div>
  );
};

const PROBLEM_MESSAGE_KEYS = {
  failed: "portfolio-import-external-symbol-search-error",
  "lookup-failed": "ticker-lookup-failed",
  unknown: "ticker-unknown-without-market-data",
} as const;

interface AutoCompleteProps {
  /** Without market data to search, looks a typed ticker up among the assets the server has. */
  acceptsTypedTicker?: boolean;
  /** An empty ticker takes the last pick back: the text was changed. */
  onTickerSelected: (ticker: string, listing?: TickerAutocompleteItem) => void;
  selectedTicker?: string | null;
  inputProps?: InputHTMLAttributes<HTMLInputElement>;
  variant?: "default" | "compact";
}

const TickerAutoComplete: React.FC<AutoCompleteProps> = ({
  acceptsTypedTicker = false,
  onTickerSelected,
  selectedTicker,
  inputProps,
  variant = "default",
}) => {
  const t = useTranslations();
  const { autocomplete, autocompleteState, inputElement, attachInput, panelRef, environmentRef, onItemClick, searchProblem } =
    useTickerAutocomplete({ acceptsTypedTicker, selectedTicker, onTickerSelected });

  const showNoResults =
    (!searchProblem || searchProblem === "failed") &&
    (autocompleteState?.query?.trim().length ?? 0) > 0 &&
    autocompleteState?.status === "idle" &&
    (autocompleteState?.collections ?? []).every(({ items }) => items.length === 0);

  return (
    <div className="relative" {...autocomplete.getRootProps({})}>
      <div
        className="flex"
        ref={environmentRef as React.RefObject<HTMLDivElement>}
        role="search"
      >
        <div className="relative w-full">
          <Input
            ref={attachInput}
            {...autocomplete.getInputProps({ inputElement })}
            {...inputProps}
            className={cn(
              "bg-background text-muted-foreground",
              inputProps?.className,
            )}
          />
        </div>
      </div>
      {searchProblem && (
        <Text
          role="status"
          variant="smallText"
          className="text-muted-foreground mt-1 text-xs"
        >
          {t(
            searchProblem === "unavailable"
              ? acceptsTypedTicker
                ? "ticker-search-unavailable-type-it"
                : "ticker-search-unavailable"
              : PROBLEM_MESSAGE_KEYS[searchProblem],
          )}
        </Text>
      )}
      {autocompleteState?.isOpen && (
        <Panel ref={panelRef} {...autocomplete.getPanelProps({})}>
          {showNoResults && (
            <Text
              role="status"
              aria-live="polite"
              variant="smallText"
              className="text-muted-foreground px-2 py-2"
            >
              {t("financial-markets-explorer-no-results")}
            </Text>
          )}
          {autocompleteState?.collections.map((collection, index) => {
            const { source, items } = collection;
            return (
              <div key={`source-${index}`}>
                {items.length > 0 && (
                  <div
                    {...autocomplete.getListProps()}
                    className="overflow-auto"
                  >
                    {items.map((item) => (
                      <Item
                        key={getTickerAutocompleteItemKey(item)}
                        hit={item}
                        onTickerSelected={onItemClick}
                        variant={variant}
                        {...autocomplete.getItemProps({ item, source })}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
};

export default TickerAutoComplete;
