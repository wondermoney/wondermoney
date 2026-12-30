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
      {/* Equal tabs, until a label needs more than its fifth of a narrow bar and
          takes room from the others. With enlarged text, tabs that no longer
          fit go to another row. */}
      <ul className="flex min-h-[calc(4rem-1px)] flex-wrap">
        {PRIMARY_NAVIGATION.map(({ id, href, icon: Icon, labelKey }) => {
          const selected = id === active.id;
          return (
            <li key={id} className="max-w-full min-w-auto flex-1">
              <Link
                href={href}
                className={cn(
                  "flex h-full min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 py-1 text-center text-xs wrap-break-word focus-visible:ring-inset max-[23rem]:px-0.5",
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
