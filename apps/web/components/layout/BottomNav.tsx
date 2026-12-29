"use client";

import { useTranslations } from "next-intl";

import { Link } from "@/components/ui/Link";
import { usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

import { activeTab, PRIMARY_NAVIGATION } from "./navigation";

export default function BottomNav() {
  const active = activeTab(usePathname());
  const t = useTranslations();

  return (
    <nav
      aria-label={t("navigation.bottom-nav")}
      className="border-border bg-background fixed inset-x-0 bottom-0 z-50 border-t pb-[env(safe-area-inset-bottom)] lg:hidden"
      data-testid="bottom-nav"
    >
      <ul className="grid min-h-[calc(4rem-1px)] grid-cols-5">
        {PRIMARY_NAVIGATION.map(({ id, href, icon: Icon, labelKey }) => {
          const selected = id === active.id;
          return (
            <li key={id} className="min-w-0">
              <Link
                href={href}
                className={cn(
                  "flex h-full min-h-11 flex-col items-center justify-center gap-0.5 py-1 text-center text-xs [overflow-wrap:anywhere] focus-visible:ring-inset",
                  selected
                    ? "text-foreground font-medium"
                    : "text-muted-foreground",
                )}
                aria-current={selected ? "page" : undefined}
                data-testid={`bottom-nav-${id}`}
              >
                <Icon
                  className="size-5 shrink-0"
                  strokeWidth={selected ? 2 : 1.75}
                  aria-hidden="true"
                />
                <span>{t(labelKey)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
