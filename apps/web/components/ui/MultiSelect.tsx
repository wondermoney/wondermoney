"use client";

import { Check, ChevronDown, Loader2, X } from "lucide-react";
import { type AriaAttributes, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface MultiSelectOption {
  value: string;
  label: string;
  /** Other words the search finds the option by. */
  keywords?: string[];
}

/**
 * Search answered by the server, for a list too long to load whole (a household's merchants).
 * The caller sends `value` to the API and passes the page it gets back as `options`; picked
 * options outside that page stay listed, ticked and named through `selectedOptions`.
 */
export interface MultiSelectServerSearch {
  value: string;
  onValueChange: (value: string) => void;
  /** Every picked option the caller knows the label of, listed first while it matches. */
  selectedOptions: MultiSelectOption[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  loadingText: string;
  errorText: string;
  retryText: string;
}

export interface MultiSelectProps extends Pick<
  AriaAttributes,
  "aria-describedby" | "aria-invalid"
> {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
  label: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  clearText: string;
  formatSelectedCount: (count: number) => string;
  className?: string;
  serverSearch?: MultiSelectServerSearch;
}

/**
 * Controlled searchable multi-select dropdown backed by `Popover` + `Command`.
 * Presentation-only: callers supply localized strings via props.
 */
export function MultiSelect({
  options,
  selected,
  onChange,
  label,
  placeholder,
  searchPlaceholder,
  emptyText,
  clearText,
  formatSelectedCount,
  className,
  serverSearch,
  ...ariaProps
}: MultiSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [localSearch, setLocalSearch] = useState("");
  const search = serverSearch?.value ?? localSearch;
  const setSearch = serverSearch?.onValueChange ?? setLocalSearch;
  const selectedOptions = serverSearch?.selectedOptions;

  const selectedLabels = useMemo(() => {
    const labels = new Map(
      [...(selectedOptions ?? []), ...options].map((o) => [o.value, o.label]),
    );
    return selected.map((value) => labels.get(value)).filter(Boolean);
  }, [selected, options, selectedOptions]);

  const filteredOptions = useMemo(() => {
    const term = search.trim().toLowerCase();
    const matches = (option: MultiSelectOption) =>
      [option.label, ...(option.keywords ?? [])].some((text) =>
        text.toLowerCase().includes(term),
      );
    if (!selectedOptions) return options.filter(matches);
    // The server already matched `options`; picked ones lead the list.
    const picked = selectedOptions.filter(
      (option) => selected.includes(option.value) && matches(option),
    );
    const pickedValues = new Set(picked.map((option) => option.value));
    return [
      ...picked,
      ...options.filter((option) => !pickedValues.has(option.value)),
    ];
  }, [options, search, selected, selectedOptions]);

  const toggle = (value: string) => {
    onChange(
      selected.includes(value)
        ? selected.filter((v) => v !== value)
        : [...selected, value],
    );
  };

  const clear = () => onChange([]);

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        {/* The `input` surface, not `outline`: this is a form control, and the
            violet outline made an empty filter read as an active one. Two
            names fit the trigger; past that a count says more than a
            truncated list. */}
        <Button
          {...ariaProps}
          variant="input"
          role="combobox"
          aria-expanded={isOpen}
          className={cn("w-full justify-between text-left", className)}
          aria-label={label}
        >
          <span
            className={cn(
              "truncate",
              selected.length === 0 && "text-muted-foreground",
            )}
          >
            {selected.length === 0
              ? placeholder
              : selected.length <= 2 &&
                  selectedLabels.length === selected.length
                ? selectedLabels.join(", ")
                : formatSelectedCount(selected.length)}
          </span>
          <ChevronDown className="icon-control opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-72 p-0"
        align="start"
      >
        {/* `shouldFilter={false}`: the options are filtered above, by label
            and keywords.
            cmdk's own filter reads each item's `value`, the key, so it hid
            every match. */}
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            value={search}
            onValueChange={setSearch}
            maxLength={serverSearch ? 200 : undefined}
          />
          <CommandList aria-busy={serverSearch?.isLoading || undefined}>
            {serverSearch?.isLoading ? (
              <div
                role="status"
                className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-sm"
              >
                <Loader2
                  className="icon-control animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                {serverSearch.loadingText}
              </div>
            ) : serverSearch?.isError ? (
              <div className="flex flex-col items-center gap-3 px-4 py-6 text-center text-sm">
                <p role="alert" className="text-muted-foreground">
                  {serverSearch.errorText}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={serverSearch.onRetry}
                >
                  {serverSearch.retryText}
                </Button>
              </div>
            ) : (
              <CommandEmpty>{emptyText}</CommandEmpty>
            )}
            <CommandGroup>
              {selected.length > 0 && (
                <div className="flex items-center justify-between px-2 py-2">
                  <span className="text-muted-foreground text-xs">
                    {formatSelectedCount(selected.length)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto px-2 py-1 text-xs"
                    onClick={clear}
                  >
                    <X className="icon-control" />
                    {clearText}
                  </Button>
                </div>
              )}
              {!serverSearch?.isLoading &&
                !serverSearch?.isError &&
                filteredOptions.map((option) => {
                  const isSelected = selected.includes(option.value);
                  return (
                    <CommandItem
                      key={option.value}
                      value={option.value}
                      onSelect={() => toggle(option.value)}
                      aria-checked={isSelected}
                      className="flex cursor-pointer items-center justify-between"
                    >
                      <span className="truncate">{option.label}</span>
                      {isSelected && <Check className="icon-control" />}
                    </CommandItem>
                  );
                })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
