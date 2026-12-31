"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  answerDates,
  answerRows,
  reportsOverview,
  reviewHistory,
  reviewMondays,
  reviewMonth,
  type WeekAction,
  type WeekDetail,
  type WeekEntry,
  type WeekOverview,
} from "@wondermoney/shared/first-answer";
import { isAxiosError } from "axios";
import { CalendarDays, CheckCircle2, ChevronRight, Minus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import api from "@/lib/api/api";
import useProfile from "@/lib/api/user/useProfile";
import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { getCategoryDisplayName } from "@/lib/utils/categories";

const path = "/v1/user/me/weekly-reviews";

export function WeeklyReviewHistory() {
  const { data } = useUserPreferences();
  return data?.previewFeatures ? (
    <WeeklySummary reports />
  ) : null;
}

type Props = { children?: ReactNode; reports?: boolean; homeBlocked?: boolean };

export function WeeklySummary(props: Props) {
  const { data } = useProfile({ fetch: false });
  if (!data?.reviewScope || data.demo) return props.children;
  return (
    <ScopedReview key={data.reviewScope} scope={data.reviewScope} {...props} />
  );
}

function ScopedReview({
  scope,
  children,
  reports,
  homeBlocked,
}: Props & { scope: string }) {
  const t = useTranslations("weeklySummary");
  const common = useTranslations("firstAnswer");
  const translate = useTranslations();
  const locale = useLocale();
  const { hidden } = usePrivacyMode();
  const client = useQueryClient();
  const root = ["reports", "weekly-reviews", scope] as const;
  const key = [...root, "list"] as const;
  const [showHistory, setShowHistory] = useState(false);
  const [selected, select] = useState<string>();
  const [expanded, expand] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const weeks = useInfiniteQuery({
    queryKey: key,
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }) =>
      (
        await api.get<WeekOverview>(path, {
          params: pageParam ? { before: pageParam } : undefined,
          signal,
        })
      ).data,
    getNextPageParam: (page) => page.before,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: reports ? false : 30000,
  });
  const page = weeks.data?.pages[0];
  const overview = reports && page ? reportsOverview(page) : page;
  const current = overview?.current;
  const history = reviewHistory(weeks.data?.pages ?? []);
  const active =
    selected === current?.ref
      ? current
      : history.find((w) => w.ref === selected);
  const detail = useQuery({
    queryKey: [...root, "detail", selected, active?.revision],
    queryFn: async ({ signal }) =>
      (await api.get<WeekDetail>(path + "/" + selected, { signal })).data,
    enabled: !!active && !hidden,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  function close() {
    select(undefined);
    expand(false);
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : heading.current)?.focus(),
    );
  }
  const decision = useMutation({
    mutationFn: async ({
      entry,
      action,
    }: {
      entry: WeekEntry;
      action: WeekAction;
    }) =>
      (
        await api.post<WeekOverview>(path + "/" + entry.ref + "/actions", {
          action,
          revision: entry.revision,
        })
      ).data,
    onMutate: async () => {
      await client.cancelQueries({ queryKey: root });
    },
    onSuccess: (next, { action }) => {
      client.setQueryData(key, { pages: [next], pageParams: [""] });
      if (!reports && action === "skip")
        track("in_app_nudge_interacted", {
          nudge: "weekly_spending_summary",
          action: "dismissed",
        });
      close();
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: root });
    },
    retry: false,
    networkMode: "always",
  });
  const busy = decision.isPending;
  useTrackNudgeShown(
    "weekly_spending_summary",
    !reports && !homeBlocked && !active && current?.status === "ready",
  );
  const range = (entry: WeekEntry) => answerDates(locale, entry.from, entry.to);
  function open(entry: WeekEntry, button: HTMLButtonElement) {
    opener.current = button;
    decision.reset();
    select(entry.ref);
    expand(false);
    requestAnimationFrame(() => heading.current?.focus());
    if (!reports && entry.status === "ready")
      track("in_app_nudge_interacted", {
        nudge: "weekly_spending_summary",
        action: "clicked",
      });
  }
  const retry = (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      {t("error")}
      <Button
        variant="link"
        disabled={busy}
        onClick={() => {
          decision.reset();
          void client.invalidateQueries({ queryKey: root });
        }}
      >
        {common("retry")}
      </Button>
    </div>
  );
  // A background refresh can revoke access while a cached detail is open.
  if (weeks.isError) {
    const status = isAxiosError(weeks.error) && weeks.error.response?.status;
    if (status === 404 && !weeks.data) return children;
    if (status === 401 || status === 403 || status === 404) return null;
    if (!weeks.data) return retry;
  }
  if (!overview) return null;
  if (!reports && !overview.started) return children;
  if (!reports && homeBlocked) return null;
  if (!current && (!reports || !history.length)) return null;
  const reviewed = detail.data?.entry;
  const summary = detail.data?.summary;
  const comparison = detail.data?.comparison;
  const historical = active?.status !== "ready";
  const mondays = reviewMondays(overview, locale);
  const period = active ?? current;
  const headingText = active
    ? t("numbers")
    : !current
      ? t("history")
      : current.status === "finished"
        ? t("done")
        : current.status === "skipped"
          ? t("gap")
          : t("invitation");
  return (
    <Card className="flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
        <span className="flex items-center gap-2">
          <CalendarDays aria-hidden className="text-primary size-5" />
          {t("title")}
        </span>
        <span
          aria-live="polite"
          className="text-muted-foreground text-xs tabular-nums"
        >
          {reviewMonth(locale, overview.month)} ·{" "}
          {t("completed", { count: overview.completed })}
        </span>
      </div>
      {!active && mondays.length > 0 && (
        <ol className="flex flex-wrap gap-2">
          {mondays.map((item) => (
            <li
              key={item.ref}
              className={`flex min-w-24 grow flex-col gap-1 rounded-lg border px-3 py-2 text-sm ${item.status === "ready" ? "bg-primary/5 border-primary/40" : "bg-muted/40 border-transparent"}`}
            >
              <span className="font-medium tabular-nums">{item.label}</span>
              <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                {item.status === "finished" ? (
                  <CheckCircle2
                    className="text-success-text size-4"
                    aria-hidden
                  />
                ) : item.status === "skipped" ? (
                  <Minus className="size-4" aria-hidden />
                ) : (
                  <span
                    aria-hidden
                    className="border-primary size-3 rounded-full border-2"
                  />
                )}
                {t(item.status)}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div>
        <h3
          ref={heading}
          tabIndex={-1}
          aria-live="polite"
          className="font-semibold"
        >
          {headingText}
        </h3>
        {period && (
          <p className="text-muted-foreground text-sm">{range(period)}</p>
        )}
      </div>
      {active ? (
        <>
          {hidden ? (
            <p>{t("hidden")}</p>
          ) : detail.isError ? (
            retry
          ) : detail.isPending ? (
            <p role="status">…</p>
          ) : !summary ? (
            <p>{t("removed")}</p>
          ) : (
            <>
              <p className="text-muted-foreground text-sm wrap-anywhere">
                {summary.account ?? common("accounts")} ·{" "}
                {common("payments", { count: summary.count })}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                {common("total")}
                <Amount value={summary.total} currency={summary.currency} />
              </div>
              {comparison && (
                <p className="text-muted-foreground text-sm">
                  {comparison.difference !== 0 && (
                    <>
                      <Amount
                        value={Math.abs(comparison.difference)}
                        currency={summary.currency}
                      />{" "}
                    </>
                  )}
                  {t(
                    comparison.difference === 0
                      ? "same"
                      : comparison.difference > 0
                        ? "more"
                        : "less",
                  )}{" "}
                  {answerDates(locale, comparison.from, comparison.to)}
                </p>
              )}
              <ul className="space-y-3">
                {answerRows(summary, expanded).map((row) => (
                  <li key={row.key} className="space-y-1">
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <span className="wrap-anywhere">
                        {row.key === "-1"
                          ? translate("uncategorized")
                          : getCategoryDisplayName(
                              translate,
                              row.name,
                              row.system,
                            )}
                      </span>
                      <Amount value={row.amount} currency={summary.currency} />
                    </div>
                    <div
                      aria-hidden
                      className="bg-muted h-1 overflow-hidden rounded-full"
                    >
                      <div
                        className="bg-primary h-full rounded-full"
                        style={{ width: row.percent + "%" }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              {summary.categories.length > 3 && (
                <Button
                  variant="link"
                  aria-expanded={expanded}
                  onClick={() => expand(!expanded)}
                >
                  {common(expanded ? "less" : "more")}
                </Button>
              )}
              {historical && (
                <p className="text-muted-foreground text-sm">{t("changes")}</p>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {summary &&
              !hidden &&
              !detail.isError &&
              current?.ref === active.ref &&
              current.status === "ready" &&
              reviewed?.status === "ready" && (
                <Button
                  disabled={busy || detail.isFetching || weeks.isError}
                  onClick={() =>
                    decision.mutate({
                      entry: reviewed,
                      action: "finish",
                    })
                  }
                >
                  {t("finish")}
                </Button>
              )}
            <Button variant="ghost" disabled={busy} onClick={close}>
              {t(historical ? "close" : "back")}
            </Button>
          </div>
        </>
      ) : (
        <>
          {current && (
            <>
              {current.status !== "ready" && (
                <p className="text-muted-foreground text-sm">
                  {t(current.status === "finished" ? "next" : "counts")}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {current.status === "skipped" ? (
                  <Button
                    disabled={busy || weeks.isError}
                    onClick={() =>
                      decision.mutate({ entry: current, action: "reopen" })
                    }
                  >
                    {t("reopen")}
                  </Button>
                ) : (
                  <Button
                    disabled={busy}
                    variant={current.status === "ready" ? "default" : "outline"}
                    onClick={(e) => open(current, e.currentTarget)}
                  >
                    {t(current.status === "ready" ? "review" : "view")}
                  </Button>
                )}
                {current.status === "ready" && (
                  <Button
                    variant="ghost"
                    disabled={busy || weeks.isError}
                    onClick={() =>
                      decision.mutate({ entry: current, action: "skip" })
                    }
                  >
                    {t("skip")}
                  </Button>
                )}
              </div>
            </>
          )}
          {!reports && history.length > 0 && (
            <Button
              aria-expanded={showHistory}
              variant="link"
              onClick={() => setShowHistory(!showHistory)}
            >
              {t("history")}
            </Button>
          )}
          {(showHistory || reports) && history.length > 0 && (
            <div className="divide-y">
              {reports && current && (
                <h4 className="pb-2 text-sm font-semibold">{t("history")}</h4>
              )}
              {history.map((entry) => (
                <button
                  type="button"
                  className="flex min-h-11 w-full flex-wrap items-center gap-2 py-2 text-left text-sm"
                  key={entry.ref}
                  disabled={busy}
                  onClick={(e) => open(entry, e.currentTarget)}
                >
                  {entry.status === "finished" ? (
                    <CheckCircle2
                      className="text-success-text size-4"
                      aria-hidden
                    />
                  ) : (
                    <Minus className="size-4" aria-hidden />
                  )}
                  <span className="grow">{range(entry)}</span>
                  {t(entry.status)}
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              ))}
              {weeks.hasNextPage && (
                <Button
                  variant="link"
                  disabled={weeks.isFetching}
                  onClick={() => void weeks.fetchNextPage()}
                >
                  {t("older")}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {(weeks.isError || decision.isError) && retry}
    </Card>
  );
}
