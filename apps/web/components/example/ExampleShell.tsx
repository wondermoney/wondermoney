"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import {
  Briefcase,
  FlaskConical,
  Home,
  type LucideIcon,
  PieChart,
  ReceiptText,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { pageColumn } from "@/components/layout/page-column";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { usePathname, useRouter } from "@/i18n/navigation";
import useAccounts from "@/lib/api/account/useAccounts";
import {
  type ExampleVisitSource,
  holdExampleVisit,
  useExampleVisit,
} from "@/lib/example/example-visit";
import {
  createExampleQueryClient,
  useExampleHousehold,
} from "@/lib/example/useExample";
import { getFirstRunStepRoute } from "@/lib/onboarding/firstRunOnboarding";
import { cn } from "@/lib/utils";

const SCREENS: readonly { href: string; icon: LucideIcon; labelKey: string }[] =
  [
    { href: "/example", icon: Home, labelKey: "navigation.home" },
    {
      href: "/example/transactions",
      icon: ReceiptText,
      labelKey: "navigation.transactions",
    },
    {
      href: "/example/budgets",
      icon: PieChart,
      labelKey: "navigation.budgets",
    },
    {
      href: "/example/portfolio",
      icon: Briefcase,
      labelKey: "navigation.portfolio",
    },
  ];

/** Where the three real ways in are: the first run's account step, or the card on Home. */
const OWN_DATA: Record<ExampleVisitSource, string> = {
  first_run: getFirstRunStepRoute("account"),
  home: "/",
};

/**
 * The place example data is shown in, and the only one. It is not the app's own shell: no
 * assistant, no command palette, no settings, nothing that reads or changes the person's household.
 * A frame in a colour the app uses nowhere else goes round the whole screen, and the bar at its top
 * says whose data this is not. Both sit outside what scrolls, and nothing closes them.
 *
 * It opens only for a visit the person just started (`ExampleDataOption`) and while their
 * household has no account. Anything else, a reload or a link included, goes to their own Home.
 */
export function ExampleShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const visit = useExampleVisit();
  // Asked of the person's own household, through the app's own cache.
  const { data } = useAccounts();
  const hasAccount = (data?.accounts?.length ?? 0) > 0;
  const open = visit !== null && !hasAccount;
  const goHome = useEffectEvent(() => router.replace("/"));

  useEffect(holdExampleVisit, []);
  useEffect(() => {
    if (!open) goHome();
  }, [open]);

  if (!open) return null;
  return (
    <ExampleFrame
      source={visit}
      onOwnData={() => router.push(OWN_DATA[visit])}
      onClosed={() => router.replace("/")}
    >
      {children}
    </ExampleFrame>
  );
}

function ExampleFrame({
  source,
  onOwnData,
  onClosed,
  children,
}: {
  source: ExampleVisitSource;
  onOwnData: () => void;
  onClosed: () => void;
  children: ReactNode;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const [queryClient] = useState(() => createExampleQueryClient(onClosed));
  const screen = SCREENS.find(({ href }) => href === pathname) ?? SCREENS[0];

  return (
    <QueryClientProvider client={queryClient}>
      <div
        data-testid="example-frame"
        data-source={source}
        className="border-example bg-example flex h-dvh flex-col border-8 border-t-0"
      >
        <section
          aria-label={t("exampleData.label")}
          className="text-example-foreground flex shrink-0 flex-wrap items-center justify-between gap-2 px-2 py-2 sm:gap-4 sm:px-4"
        >
          {/* Read out again on every screen, as the name of the screen in it changes. */}
          <p
            role="status"
            aria-atomic="true"
            className="flex min-w-0 flex-1 basis-40 items-center gap-2 text-sm font-semibold"
          >
            <FlaskConical className="size-4 shrink-0" aria-hidden="true" />
            <span>
              {t("exampleData.bar")}
              <span className="sr-only"> {t(screen.labelKey)}</span>
            </span>
          </p>
          <Button
            type="button"
            size="sm"
            className="bg-example-foreground text-example hover:bg-example-foreground/90 focus-visible:ring-example-foreground shrink-0 max-sm:h-11 max-sm:px-2"
            onClick={onOwnData}
          >
            {t("exampleData.action")}
          </Button>
        </section>
        {/* The band is pale on the light canvas, so its inner edge is drawn in the ink. */}
        <div className="bg-background border-example-foreground flex min-h-0 flex-1 flex-col border lg:flex-row">
          <ExampleNavigation current={screen.href} />
          <main
            // A new screen starts at its top.
            key={pathname}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto"
          >
            <div className={`${pageColumn} pt-4 pb-16 lg:pt-8`}>
              {children}
            </div>
          </main>
        </div>
      </div>
    </QueryClientProvider>
  );
}

/**
 * The example's own screens, and the example household where the person's name and menu would be.
 * A column beside the screen on desktop; on a phone a row under the bar.
 */
function ExampleNavigation({ current }: { current: string }) {
  const t = useTranslations();
  const { data: household } = useExampleHousehold();

  return (
    <div className="border-border flex shrink-0 flex-col border-b lg:w-62 lg:justify-between lg:border-r lg:border-b-0">
      <nav
        aria-label={t("exampleData.nav")}
        className="order-last overflow-x-auto lg:order-first"
      >
        <ul className="flex gap-6 px-4 lg:flex-col lg:gap-0.5 lg:p-3">
          {SCREENS.map(({ href, icon: Icon, labelKey }) => {
            const active = href === current;
            return (
              <li key={href} className="shrink-0">
                <Link
                  href={href}
                  prefetch={false}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-11 items-center gap-3 text-sm whitespace-nowrap lg:h-9 lg:px-3",
                    active
                      ? "text-foreground lg:bg-primary/10 lg:text-primary font-medium max-lg:rounded-none max-lg:shadow-[inset_0_-2px_0_var(--primary)]"
                      : "text-muted-foreground hover:text-foreground lg:hover:bg-foreground/5",
                  )}
                >
                  <Icon
                    className="hidden size-5 lg:block"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  {t(labelKey)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <p className="lg:border-border flex min-w-0 items-baseline gap-x-2 px-4 pt-3 lg:flex-col lg:border-t lg:p-6">
        <span className="text-foreground truncate text-sm font-medium lg:max-w-full">
          {household?.name}
        </span>
        <span className="text-muted-foreground shrink-0 text-xs">
          {t("exampleData.household")}
        </span>
      </p>
    </div>
  );
}
