import { useTranslations } from "next-intl";

/** The API's asset classes, by the name it gives them, and the words for each. */
const ASSET_CLASS_KEYS = {
  Equities: "equities",
  "Fixed Income": "fixed-income",
  "Cash & Equivalents": "cash-equivalents",
  Alternatives: "alternatives",
  Crypto: "crypto",
  Unclassified: "unclassified",
} as const;

/** Names an asset class in the reader's language; one without words here keeps the API's name. */
export function useAssetClassName(): (assetClass: string) => string {
  const t = useTranslations("asset-classes");
  return (assetClass) =>
    Object.hasOwn(ASSET_CLASS_KEYS, assetClass)
      ? t(ASSET_CLASS_KEYS[assetClass as keyof typeof ASSET_CLASS_KEYS])
      : assetClass;
}
