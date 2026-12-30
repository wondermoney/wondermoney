"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import BankConnectionReturn from "@/components/settings/BankConnectionReturn";
import Profile from "@/components/settings/Profile";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useFeature } from "@/lib/api/instance/useInstance";
import useAiHidden from "@/lib/api/user-preferences/useAiHidden";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/lib/utils/useHydrated";

const Security = dynamic(() => import("@/components/settings/Security"));
const ApiTokens = dynamic(() => import("@/components/settings/ApiTokens"));
const ConnectAiClient = dynamic(
  () => import("@/components/settings/ConnectAiClient"),
);
const CalendarFeed = dynamic(
  () => import("@/components/settings/CalendarFeed"),
);
const Privacy = dynamic(() => import("@/components/settings/Privacy"));
const Connections = dynamic(
  () => import("@/components/settings/Connections/Connections"),
);
const BankProvider = dynamic(
  () => import("@/components/settings/BankProvider/EnableBankingKeySettings"),
);
const Appearance = dynamic(() => import("@/components/settings/Appearance"));
const Assistant = dynamic(() => import("@/components/settings/Assistant"));
const UserCategoriesTable = dynamic(
  () => import("@/components/settings/Categories"),
);
const Tags = dynamic(() => import("@/components/settings/Tags"));
const Rules = dynamic(() => import("@/components/settings/Rules"));
const Household = dynamic(() => import("@/components/settings/Household"));
const Notifications = dynamic(
  () => import("@/components/settings/Notifications"),
);

const tabs = [
  { name: "profile", label: "navigation.profile", Component: Profile },
  { name: "security", label: "navigation.security", Component: Security },
  { name: "api-tokens", label: "navigation.api-tokens", Component: ApiTokens },
  {
    name: "calendar-feed",
    label: "navigation.calendar-feed",
    Component: CalendarFeed,
  },
  { name: "privacy", label: "navigation.privacy", Component: Privacy },
  {
    name: "bank-provider",
    label: "navigation.bank-provider",
    Component: BankProvider,
  },
  {
    name: "connections",
    label: "navigation.connections",
    Component: Connections,
  },
  {
    name: "appearance",
    label: "navigation.appearance",
    Component: Appearance,
  },
  { name: "assistant", label: "navigation.assistant", Component: Assistant },
  {
    name: "categories",
    label: "navigation.categories",
    Component: UserCategoriesTable,
  },
  { name: "tags", label: "navigation.tags", Component: Tags },
  { name: "rules", label: "navigation.rules", Component: Rules },
  { name: "household", label: "navigation.household", Component: Household },
  {
    name: "notifications",
    label: "navigation.notifications",
    Component: Notifications,
  },
];

/** Settings destinations grouped by task: a side menu on a wide screen, a list on a narrow one. */
const TAB_GROUPS: readonly { label: string; tabs: readonly string[] }[] = [
  {
    label: "navigation.settings-group-account",
    tabs: [
      "profile",
      "security",
      "api-tokens",
      "calendar-feed",
      "privacy",
      "household",
    ],
  },
  {
    label: "navigation.settings-group-money",
    tabs: ["bank-provider", "connections", "categories", "tags", "rules"],
  },
  {
    label: "navigation.settings-group-preferences",
    tabs: ["appearance", "assistant", "notifications"],
  },
];

const SettingsPage = () => {
  const t = useTranslations();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const router = useRouter();
  const pathname = usePathname();
  // The Assistant tab holds the assistant's settings and the Pending changes
  // list. A server with no assistant model can still take proposals from an
  // MCP client, so the tab stays while MCP is on (and the person has not hidden
  // AI); with neither there is nothing to show, so the tab goes and
  // `?tab=assistant` falls back to Profile like any unknown tab.
  //
  // Read only after hydration. The server has no `/v1/instance` answer and
  // renders the tab; the sidebar, hydrated first, has often fetched it by the
  // time this segment hydrates, so a server with no assistant dropped the tab
  // mid-hydration and React threw away the whole tab strip (a hydration
  // mismatch on every hard load of /settings).
  const hydrated = useHydrated();
  const assistantFeature = useFeature((features) => features.ai.assistant);
  // An older API that does not report `mcp` reads as on, like every other feature.
  const mcpFeature = useFeature((features) => features.mcp !== false);
  const aiHidden = useAiHidden();
  const assistantAvailable =
    !hydrated || assistantFeature || (mcpFeature && !aiHidden);
  const visibleTabs = tabs.filter(
    (tab) => tab.name !== "assistant" || assistantAvailable,
  );
  const selectedTabConfig =
    visibleTabs.find((tab) => tab.name === tabParam) ??
    visibleTabs.find((tab) => tab.name === "profile") ??
    visibleTabs[0];
  const selectedTab = selectedTabConfig?.name ?? "profile";
  const SelectedComponent = selectedTabConfig?.Component;

  // Get a new searchParams string by merging the current searchParams with a provided key/value
  // pair
  const createQueryString = useCallback(
    (name: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("connect");
      params.set(name, value);

      return params.toString();
    },
    [searchParams],
  );

  const handleTabChange = (tab: string) => {
    router.push(pathname + "?" + createQueryString("tab", tab));
  };

  return (
    <PageShell>
      {/* The route's own <h1>: the top bar's navigation is not part of the
          outline, so without it a screen reader's heading list would start at
          the first tab panel's own heading. */}
      <PageHeader title={t("navigation.settings")} />
      <BankConnectionReturn />
      <div className="flex flex-col gap-6 lg:mt-4 lg:flex-row lg:gap-16">
        <nav
          aria-label={t("navigation.settings")}
          className="hidden w-48 shrink-0 flex-col gap-6 lg:flex"
        >
          {TAB_GROUPS.map((group) => (
            <div key={group.label}>
              <p
                id={`settings-${group.label}`}
                className="text-muted-foreground px-3 pb-2 text-xs"
              >
                {t(group.label)}
              </p>
              <ul
                aria-labelledby={`settings-${group.label}`}
                className="flex flex-col gap-0.5"
              >
                {group.tabs.map((name) => {
                  const tab = visibleTabs.find(
                    (candidate) => candidate.name === name,
                  );
                  if (!tab) return null;
                  const current = tab.name === selectedTab;
                  return (
                    <li key={tab.name}>
                      <Link
                        href={
                          pathname + "?" + createQueryString("tab", tab.name)
                        }
                        aria-current={current ? "page" : undefined}
                        className={cn(
                          "focus-visible:ring-ring flex min-h-9 items-center rounded-md px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none",
                          current
                            ? "bg-primary/10 text-primary font-medium"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        {t(tab.label)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="w-full lg:hidden">
          <label className="sr-only" htmlFor="settings-section">
            {t("navigation.settings")}
          </label>
          <Select value={selectedTab} onValueChange={handleTabChange}>
            <SelectTrigger id="settings-section" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TAB_GROUPS.map((group) => (
                <SelectGroup key={group.label}>
                  <SelectLabel>{t(group.label)}</SelectLabel>
                  {group.tabs.map((name) => {
                    const tab = visibleTabs.find(
                      (candidate) => candidate.name === name,
                    );
                    return tab ? (
                      <SelectItem key={tab.name} value={tab.name}>
                        {t(tab.label)}
                      </SelectItem>
                    ) : null;
                  })}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div
          role="region"
          aria-label={selectedTabConfig ? t(selectedTabConfig.label) : undefined}
          className="min-w-0 flex-1 lg:max-w-4xl"
        >
          {SelectedComponent ? (
            selectedTab === "api-tokens" ? (
              searchParams.get("connect") === "oauth" && !aiHidden ? (
                <>
                  <ConnectAiClient oauthFirst />
                  <SelectedComponent />
                </>
              ) : (
                <>
                  <SelectedComponent />
                  <ConnectAiClient />
                </>
              )
            ) : (
              <SelectedComponent />
            )
          ) : null}
        </div>
      </div>
    </PageShell>
  );
};

export default SettingsPage;
