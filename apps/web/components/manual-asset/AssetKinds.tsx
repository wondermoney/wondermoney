"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import type { ManualAsset } from "@/lib/api/manual-asset/types";

/** The total beside it, split by what the assets are, each kind on the same scale. */
export default function AssetKinds({
  kinds,
  currency,
}: {
  /** Largest first (`valueByKind`). */
  kinds: { kind: ManualAsset["kind"]; value: number }[];
  currency: string;
}) {
  const t = useTranslations("assets");
  const most = Math.max(...kinds.map(({ value }) => value));

  return (
    <ul className="flex flex-col gap-4 text-sm">
      {kinds.map(({ kind, value }) => (
        <li key={kind} className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-foreground">{t(`kinds.${kind}`)}</span>
            <Amount value={value} currency={currency} className="font-mono" />
          </div>
          <div
            aria-hidden="true"
            className="bg-border h-2.5 overflow-hidden rounded-sm"
          >
            <div
              className="bg-chart-1 h-full rounded-sm"
              style={{
                width: `${most > 0 ? Math.max(0, (value / most) * 100) : 0}%`,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
