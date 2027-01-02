"use client";

import {
  CalendarClock,
  ChevronRight,
  CircleHelp,
  FlaskConical,
  Landmark,
  Lightbulb,
  LogOut,
  type LucideIcon,
  MessageSquareMore,
  ReceiptText,
  Settings,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { openAssistant } from "@/components/assistant/assistant-store";
import Feedback from "@/components/layout/Feedback";
import { isPrimary } from "@/components/layout/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { useVisibleNavigation } from "@/components/layout/useVisibleNavigation";
import VersionInfo from "@/components/layout/VersionInfo";
import { Link } from "@/components/ui/Link";
import { useFeature } from "@/lib/api/instance/useInstance";
import { useIsDemoProfile } from "@/lib/api/user/useProfile";
import useAiHidden from "@/lib/api/user-preferences/useAiHidden";
import { useUser } from "@/lib/auth/user-context";
import { useSignOut } from "@/lib/auth/useSignOut";
import { docsHomeUrl, getDocsLink } from "@/lib/docs-links";
import { instanceConfig } from "@/lib/instance";

const rowClass =
  "hover:bg-accent flex min-h-13 w-full items-center gap-3 py-2 text-left text-sm font-medium";

function Destination({
  icon: Icon,
  label,
  href,
  external,
}: {
  icon: LucideIcon;
  label: string;
  href: string;
  external?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        className={rowClass}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
      >
        <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-lg">
          <Icon className="icon-control" aria-hidden />
        </span>
        {label}
        <ChevronRight
          className="text-muted-foreground icon-control ml-auto"
          aria-hidden
        />
      </Link>
    </li>
  );
}

const accountIcons: Record<string, LucideIcon> = {
  "accounts.overview": Landmark,
  "accounts.transactions": ReceiptText,
  "accounts.recurring": CalendarClock,
};

export default function MorePage() {
  const t = useTranslations();
  const locale = useLocale();
  const user = useUser();
  const signOut = useSignOut();
  const isDemo =
    useIsDemoProfile({ fetch: false }) ||
    (instanceConfig.demoEmail !== null &&
      user?.email === instanceConfig.demoEmail);
  const items = useVisibleNavigation();
  const accounts = items.find((item) => item.id === "accounts");
  const assistantAvailable = useFeature((features) => features.ai.assistant);
  const aiHidden = useAiHidden();

  return (
    <PageShell className="max-w-2xl">
      <PageHeader title={t("more")} />
      <ul className="divide-border divide-y" aria-label={t("more")}>
        {items
          .filter((item) => !isPrimary(item))
          .map((item) => (
            <Destination
              key={item.id}
              icon={item.icon}
              label={t(item.labelKey)}
              href={item.href}
            />
          ))}
        <Destination icon={Settings} label={t("settings")} href="/settings" />
        <Destination
          icon={CircleHelp}
          label={t("help")}
          href={docsHomeUrl(locale)}
          external
        />
        {assistantAvailable && !aiHidden ? (
          <li>
            <button
              type="button"
              className={rowClass}
              onClick={() => openAssistant()}
              data-testid="more-assistant"
            >
              <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-lg">
                <MessageSquareMore className="icon-control" aria-hidden />
              </span>
              {t("assistant.launcher")}
            </button>
          </li>
        ) : null}
      </ul>
      {accounts?.children && (
        <section className="mt-4">
          <h2 className="mb-4 text-lg font-semibold tracking-tight">
            {t(accounts.labelKey)}
          </h2>
          <ul
            className="divide-border divide-y"
            aria-label={t(accounts.labelKey)}
          >
            {accounts.children.map(({ id, href, labelKey }) => (
              <Destination
                key={id}
                icon={accountIcons[id] ?? Landmark}
                label={t(labelKey)}
                href={href}
              />
            ))}
          </ul>
        </section>
      )}
      <ul className="divide-border mt-4 divide-y">
        <Destination
          icon={Lightbulb}
          label={t("whats-new")}
          href={getDocsLink("whatsNew", locale)}
          external
        />
        <li>
          <button
            type="button"
            className={rowClass}
            onClick={() => void signOut("/auth/login")}
          >
            <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-lg">
              <LogOut className="icon-control" aria-hidden />
            </span>
            {t("logout")}
          </button>
        </li>
      </ul>
      <Feedback />
      {isDemo && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <FlaskConical className="icon-control" aria-hidden />
          {t("demo-mode")}
        </p>
      )}
      <VersionInfo />
    </PageShell>
  );
}
