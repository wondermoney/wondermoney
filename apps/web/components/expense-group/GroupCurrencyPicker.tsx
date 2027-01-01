"use client";

import { useMemo } from "react";

import { ComboBox } from "@/components/ui/combobox";
import type { Currency } from "@/lib/api/account/useCurrencies";
import { buildCurrencyOptions } from "@/lib/utils/currency-field";

/**
 * The currency of a group or a settlement: named in the reader's language and searchable, like the
 * other currency pickers. The one in use, and the group's own, lead the list and are there before
 * the list has loaded.
 */
export function GroupCurrencyPicker({
  id,
  value,
  groupCurrency = value,
  currencies = [],
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  groupCurrency?: string;
  currencies?: Currency[];
  disabled?: boolean;
  onChange: (code: string) => void;
}) {
  const options = useMemo(() => {
    const all = (buildCurrencyOptions(currencies) ?? []).map((option) => ({
      ...option,
      value: option.shortLabel,
    }));
    const first = Array.from(new Set([value, groupCurrency]));
    return [
      ...first.map(
        (code) =>
          all.find((option) => option.value === code) ?? {
            label: code,
            value: code,
          },
      ),
      ...all.filter((option) => !first.includes(option.value)),
    ];
  }, [currencies, groupCurrency, value]);

  return (
    <ComboBox
      id={id}
      disabled={disabled}
      options={options}
      value={value}
      triggerClassName="w-full justify-between"
      onSelect={(option) => option && onChange(option.value)}
    />
  );
}
