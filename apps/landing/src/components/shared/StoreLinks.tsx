import { Smartphone } from "lucide-react";

import type { Lang } from "@/lib/i18nLocale";
import { STORES, type StoreLinkPosition } from "@/lib/storeLinks";
import { getTranslations } from "@/lib/translations";
import { cn } from "@/lib/utils";

type Props = {
  locale: Lang;
  position: StoreLinkPosition;
  className?: string;
};

/**
 * The app's store listings as quiet text links, below the sign-up button and never beside it or in
 * the sticky bar. Text rather than the stores' badges: their artwork is licensed to the app's
 * developer alone, so it can't ship in an open source repository. The icon is a generic phone, not
 * a store's logo. A phone shows its own store only, and the tag and the click event are added by
 * the document's listener (`storeLinks.ts`).
 */
export default function StoreLinks({ locale, position, className }: Props) {
  const label = getTranslations(locale)("global.mobileApp");

  return (
    <div className={cn("flex shrink-0 items-center gap-2 text-sm text-muted-foreground", className)}>
      <Smartphone className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <ul role="list" aria-label={label} data-store-position={position} className="flex gap-x-5">
        {STORES.map((store) => (
          <li key={store.id} data-store={store.id}>
            <a
              href={store.href}
              rel="noopener"
              className="inline-block rounded-sm py-1.5 underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
            >
              {store.name}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
