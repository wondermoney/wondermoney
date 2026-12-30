"use client";

import { ArrowLeft, SearchIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { Link } from "@/components/ui/Link";
import { usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

import AccountMenu from "./AccountMenu";
import { openCommandPalette } from "./command-palette-store";
import DemoBanner from "./DemoBanner";
import Logo from "./Logo";
import { currentSection, type NavigationItem } from "./navigation";
import PrivacyModeToggle from "./PrivacyModeToggle";
import { useVisibleNavigation } from "./useVisibleNavigation";

// Only routes without an object header need a back link from the shell.
function parentDestination(pathname: string) {
  if (pathname === "/settings") return { href: "/more", labelKey: "more" };
  if (pathname === "/accounts/transactions/review")
    return {
      href: "/accounts/transactions",
      labelKey: "navigation.transactions",
    };
  if (/^\/budgets\/[^/]+\/\d+/.test(pathname))
    return { href: "/budgets", labelKey: "navigation.budgets" };
  const scoped = pathname.match(
    /^\/(accounts|portfolio)\/([^/]+)\/transactions$/,
  );
  if (scoped)
    return {
      href: pathname.slice(0, pathname.lastIndexOf("/")),
      labelKey:
        scoped[1] === "accounts"
          ? "navigation.account"
          : "navigation.portfolio",
    };
}

/** The current section's pages, as a tab row under the bar. */
function SectionTabs({ items }: { items: NavigationItem[] }) {
  const t = useTranslations();
  const pathname = usePathname();
  const section = currentSection(items, pathname);
  const selected = useRef<HTMLAnchorElement>(null);

  // Only horizontal movement here. A full scrollIntoView would also move the page.
  useEffect(() => {
    const link = selected.current;
    const strip = link?.closest("ul");
    if (!link || !strip) return;
    const { left, right } = link.getBoundingClientRect();
    const bounds = strip.getBoundingClientRect();
    if (right > bounds.right) strip.scrollLeft += right - bounds.right + 16;
    else if (left < bounds.left) strip.scrollLeft -= bounds.left - left + 16;
  }, [pathname]);

  const parent = parentDestination(pathname);
  if (parent) {
    return (
      <Link
        href={parent.href}
        className="flex min-h-11 items-center gap-2 rounded-none px-4 text-sm font-medium"
      >
        <ArrowLeft className="icon-control" aria-hidden />
        {t(parent.labelKey)}
      </Link>
    );
  }

  // ObjectHeader supplies a named parent link on detail routes.
  if (!section?.children?.some((child) => child.href === pathname)) return null;

  return (
    <nav aria-label={t(section.labelKey)}>
      <ul className="mx-auto flex max-w-[85rem] [scrollbar-width:none] gap-6 overflow-x-auto px-4">
        {section.children.map((child) => {
          const active = pathname === child.href;
          return (
            <li key={child.id} className="shrink-0">
              <Link
                ref={active ? selected : undefined}
                href={child.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center rounded-none text-sm font-medium whitespace-nowrap transition-colors duration-[var(--duration-micro)] motion-reduce:transition-none",
                  active
                    ? "text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(child.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The shell's bar under `lg`: the wordmark, the person's menu, and the current
 * section's pages as tabs. The destinations are in the bottom tab bar; on
 * desktop the sidebar carries all of it.
 */
export default function TopBar() {
  const t = useTranslations();
  const items = useVisibleNavigation();
  const searchRef = useRef<HTMLButtonElement>(null);
  const searchLabel = t("command-palette.footer-cta");

  return (
    <header className="bg-background sticky top-0 z-40 pt-[env(safe-area-inset-top)] shadow-[inset_0_-1px_0_var(--border)] lg:hidden">
      <div className="flex h-14 items-center gap-1 px-4 shadow-[inset_0_-1px_0_var(--border)]">
        <Logo className="h-8 w-24 min-w-0 shrink before:absolute before:inset-x-0 before:-inset-y-1.5" />
        <DemoBanner compact />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            ref={searchRef}
            type="button"
            onClick={() => openCommandPalette(searchRef.current)}
            aria-label={`${searchLabel} (${t("command-palette.shortcut")})`}
            aria-keyshortcuts="Meta+K Control+K"
            title={`${searchLabel} (${t("command-palette.shortcut")})`}
            className="text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-ring flex size-11 items-center justify-center rounded-md transition-colors duration-[var(--duration-micro)] ease-out focus-visible:ring-2 focus-visible:outline-hidden motion-reduce:transition-none"
          >
            <SearchIcon className="icon-action" aria-hidden="true" />
            <span className="sr-only" aria-hidden="true">
              {t("command-palette.shortcut")}
            </span>
          </button>
          <PrivacyModeToggle />
          <AccountMenu placement="bar" />
        </div>
      </div>
      <SectionTabs items={items} />
    </header>
  );
}
