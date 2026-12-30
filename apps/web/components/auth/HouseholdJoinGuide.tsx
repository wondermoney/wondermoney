"use client";

import { VISIT_KEY } from "@wondermoney/shared/return-visit";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { useJoinGuide } from "@/lib/api/household/useJoinGuide";
import { useUser } from "@/lib/auth/user-context";
import { JOIN_COOKIE, joinCookiePath, readJoinScope } from "@/lib/household/join-guide";
import { keepOpenedLinkPage } from "@/lib/onboarding/opened-link";

export function HouseholdJoinGuide({ locale, userId }: { locale: string; userId: string }) {
  const router = useRouter();
  const t = useTranslations("household");
  const user = useUser();
  const [scope] = useState(readJoinScope);
  const query = useJoinGuide(scope);
  const leaving = useRef(false);
  const stopped = useRef(false);

  useEffect(() => {
    stopped.current = false;
    if (scope) {
      document.cookie = `${JOIN_COOKIE}=; Path=${joinCookiePath(locale)}; Max-Age=0; SameSite=Lax`;
      // As on mobile, a rejoin owns the arrival even when Skip leads straight to Home.
      try {
        localStorage.removeItem(VISIT_KEY);
      } catch {
        // Home skips reviews when local history is unavailable.
      }
    }
    return () => { stopped.current = true; };
  }, [locale, scope]);

  const invalid = !scope || (user && user.id !== userId) || query.isError || query.data === null;
  useEffect(() => {
    if (invalid) router.replace("/");
  }, [invalid, router]);

  const guide = user && query.isFetchedAfterMount && !query.isFetching && !invalid ? query.data : null;
  const follow = async () => {
    if (leaving.current || !guide || !user) return;
    leaving.current = true;
    const fresh = await query.refetch();
    if (stopped.current) return;
    if (fresh.isError || !fresh.data || fresh.data.hasAccounts !== guide.hasAccounts || fresh.data.role !== guide.role) {
      leaving.current = false;
      return;
    }
    const pathname = guide.hasAccounts ? "/accounts" : "/settings";
    keepOpenedLinkPage(user.id, pathname);
    track("in_app_nudge_interacted", { action: "clicked", nudge: "household_join" });
    router.replace(guide.hasAccounts ? pathname : "/settings?tab=household");
  };

  return (
    <div className="mt-8 flex flex-col gap-6">
      <div aria-live="polite" className="space-y-2">
        {guide ? (
          <>
            <h1 className="text-2xl font-semibold">{t("guide.title")}</h1>
            <p className="text-sm">{t("guide.location")}</p>
            <p className="text-sm">
              <strong className="font-medium">{t(`roles.${guide.role}`)}</strong>{" · "}
              {t(`guide.${guide.role}`)}
            </p>
            {!guide.hasAccounts && <p className="text-muted-foreground text-sm">{t("guide.empty")}</p>}
          </>
        ) : <p className="text-muted-foreground text-sm">{t("guide.checking")}</p>}
      </div>
      <div className="flex flex-col gap-2">
        {guide && (
          <Button onClick={() => void follow()}>
            {t(guide.hasAccounts ? "guide.accounts" : "guide.members")}
          </Button>
        )}
        <Button variant="ghost" onClick={() => { stopped.current = true; router.replace("/"); }}>
          {t("guide.skip")}
        </Button>
      </div>
    </div>
  );
}
