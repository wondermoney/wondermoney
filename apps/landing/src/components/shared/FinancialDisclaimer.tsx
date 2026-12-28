import { Info } from "lucide-react";
import { useTranslations } from "@/lib/reactTranslations";
import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";

type DisclaimerKey = "global.financialDisclaimer" | "global.pageDisclaimer";

/**
 * The note that a page is not financial advice. The default calls the page a calculator, which is
 * right on the tools and the FIRE calculator; a product or article page passes `textKey`.
 */
export default function FinancialDisclaimer({
  locale,
  textKey = "global.financialDisclaimer",
}: {
  locale: Lang;
  textKey?: DisclaimerKey;
}) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <FinancialDisclaimerContent textKey={textKey} />
    </ReactTranslationsProvider>
  );
}

function FinancialDisclaimerContent({ textKey }: { textKey: DisclaimerKey }) {
  const { t } = useTranslations();

  return (
    <div
      role="note"
      className="mx-auto flex max-w-3xl gap-3 rounded-lg border border-border bg-paper-2 px-5 py-4 text-sm text-muted-foreground"
    >
      <Info
        className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <p>{t(textKey)}</p>
    </div>
  );
}
