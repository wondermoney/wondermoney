"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type AnswerAction,
  type AnswerCategory,
  answerDates,
  type AnswerReport,
  answerRows,
  type HomeProgress,
  matchesAnswer,
  showsAnswerSteps,
} from "@wondermoney/shared/first-answer";
import { isAxiosError } from "axios";
import { ChartPie, CheckCircle2, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/components/ui/Link";
import { Switch } from "@/components/ui/switch";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import api from "@/lib/api/api";
import useProfile from "@/lib/api/user/useProfile";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { getCategoryDisplayName } from "@/lib/utils/categories";

const path = "/v1/user/me/home-progress";

export function FirstAnswer({
  onShown,
  report,
  settings = false,
}: {
  /** Told while the card with its steps stands on Home, so nothing beside it asks for the same. */
  onShown?: (shown: boolean) => void;
  report?: AnswerReport;
  settings?: boolean;
}) {
  const { data: profile } = useProfile({ fetch: false });
  if (!profile?.reviewScope || profile.demo) return null;
  return (
    <ScopedAnswer
      key={profile.reviewScope}
      scope={profile.reviewScope}
      report={report}
      settings={settings}
      onShown={onShown}
    />
  );
}

function ScopedAnswer({
  scope,
  onShown,
  report,
  settings,
}: {
  scope: string;
  onShown?: (shown: boolean) => void;
  report?: AnswerReport;
  settings: boolean;
}) {
  const t = useTranslations("firstAnswer");
  const translate = useTranslations();
  const locale = useLocale();
  const { hidden } = usePrivacyMode();
  const client = useQueryClient();
  const homeKey = ["home-progress", scope] as const;
  const key = report ? [...homeKey, "report", report.month] : homeKey;
  const [reveal, setReveal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [category, setCategory] = useState<string>();
  const lastButton = useRef<string | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      (
        await api.get<HomeProgress>(path, {
          signal,
          params: report && { month: report.month },
        })
      ).data,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    refetchInterval: (q) =>
      settings ||
      report ||
      ["disabled", "closed"].includes(q.state.data?.state ?? "")
        ? false
        : 30000,
  });
  const result = query.data;
  const state = result?.state;
  const summary = result?.summary;
  const shown = state === "answered" || (state === "ready" && reveal);
  const detail = useQuery({
    queryKey: [...key, result?.revision, category],
    enabled: shown && !!category && !hidden,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await api.get<HomeProgress>(path, { params: { category }, signal }))
        .data,
  });
  const mutation = useMutation({
    mutationFn: async (action: AnswerAction) =>
      (
        await api.post<HomeProgress>(path + "/actions", {
          action,
          revision: result?.revision,
          ...(report && { month: report.month }),
        })
      ).data,
    onMutate: async () => {
      await client.cancelQueries({ queryKey: homeKey });
    },
    onSuccess: (next, action) => {
      client.setQueryData(key, next);
      void client.invalidateQueries({ queryKey: ["reports", "weekly-reviews", scope] });
      if (report) client.setQueryData(homeKey, next);
      if (action === "seen" || action === "snooze")
        track("in_app_nudge_interacted", {
          nudge: "first_answer",
          action: action === "seen" ? "completed" : "dismissed",
        });
    },
    onError: () => {
      void query.refetch();
    },
    retry: false,
  });
  const action = mutation.mutate;
  const busy = mutation.isPending;
  const failed = mutation.isError;
  useTrackNudgeShown(
    "first_answer",
    !report && !settings && state === "ready" && !hidden && !reveal,
  );
  // Only a successful foreground render earns the last step. A prefetch never does.
  const visibleAnswer =
    !settings &&
    !hidden &&
    !query.isError &&
    state === "ready" &&
    !!summary &&
    (report ? matchesAnswer(report, summary) : reveal);
  useEffect(() => {
    if (!visibleAnswer || busy || failed) return;
    const frame = requestAnimationFrame(() => {
      if (document.visibilityState === "visible") action("seen");
    });
    return () => cancelAnimationFrame(frame);
  }, [visibleAnswer, busy, failed, action, query.dataUpdatedAt]);
  const stepsShown =
    !report && !settings && !query.isError && showsAnswerSteps(state);
  useEffect(() => {
    if (!stepsShown) return;
    onShown?.(true);
    return () => onShown?.(false);
  }, [stepsShown, onShown]);
  if (report) return null;
  if (isAxiosError(query.error) && query.error.response?.status === 404)
    return null;
  const retry = (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <span>{t("error")}</span>
      <Button
        variant="link"
        disabled={busy}
        onClick={() => {
          if (failed && !query.isError) action(mutation.variables);
          else {
            mutation.reset();
            void query.refetch();
          }
        }}
      >
        {t("retry")}
      </Button>
    </div>
  );
  if (query.isError) return retry;
  if (!result || (!settings && state === "closed")) return null;
  if (settings)
    return (
      <div className="mt-4">
        <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
          {t("toggle")}
          <Switch
            disabled={busy}
            checked={state !== "disabled"}
            onCheckedChange={(v) => action(v ? "enable" : "disable")}
          />
        </label>
        <p className="text-sm text-muted-foreground">
          {state !== "answered" && state !== "closed" && state !== "disabled" && t("startReview") + " "}
          {t("reviewTiming")}
        </p>
        {failed && retry}
      </div>
    );
  if (state === "disabled") return null;
  if (state === "paused")
    return (
      <div>
        <Button
          variant="link"
          className="min-h-11"
          disabled={busy}
          onClick={() => action("resume")}
        >
          {t("resume")}
        </Button>
        {failed && retry}
      </div>
    );
  const name = (row: AnswerCategory) =>
    row.key === "-1"
      ? translate("uncategorized")
      : getCategoryDisplayName(translate, row.name, row.system);
  const selected = summary?.categories.find((row) => row.key === category);
  const steps = state === "answered" ? 3 : summary ? 2 : 1;
  const payments =
    detail.data?.revision === result.revision
      ? detail.data.summary?.payments
      : undefined;
  return (
    <Card className="flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 text-sm font-medium">
        <span className="flex items-center gap-2">
          {state === "answered" ? (
            <CheckCircle2 className="text-success-text size-5" aria-hidden />
          ) : (
            <ChartPie className="text-primary size-5" aria-hidden />
          )}
          {t("title")}
        </span>
        <span
          aria-live="polite"
          className="text-muted-foreground shrink-0 font-mono text-xs"
        >
          {steps}/3
        </span>
      </div>
      <div aria-hidden className="flex gap-1">
        {[1, 2, 3].map((step) => (
          <div
            key={step}
            className={`h-1 grow rounded-full ${step <= steps ? "bg-primary" : "bg-muted"}`}
          />
        ))}
      </div>
      <div>
        <h3
          ref={heading}
          tabIndex={-1}
          className="font-semibold wrap-anywhere"
          aria-live="polite"
        >
          {shown && !hidden && selected
            ? name(selected)
            : state === "answered"
              ? t("complete")
              : t("question")}
        </h3>
        <p className="text-muted-foreground text-sm">
          {summary
            ? hidden
              ? t("show")
              : [
                  summary.account ?? t("accounts"),
                  answerDates(locale, summary.from, summary.to),
                  t("payments", { count: selected?.count ?? summary.count }),
                ].join(" · ")
            : state === "updating"
              ? t("updating")
              : state === "incomplete"
                ? t("incomplete")
                : t("waiting")}
        </p>
      </div>
      {shown && summary && !hidden && (
        <div className="motion-safe:animate-in motion-safe:fade-in">
          {selected ? (
            <>
              {detail.isError || (detail.isSuccess && !payments) ? (
                <Button
                  variant="link"
                  onClick={() => {
                    void detail.refetch();
                    void query.refetch();
                  }}
                >
                  {t("retry")}
                </Button>
              ) : (
                <ul
                  className="max-h-64 divide-y overflow-auto"
                  aria-busy={detail.isFetching}
                >
                  {payments?.map((payment, index) => (
                    <li
                      className="flex flex-wrap justify-between gap-2 py-2 text-sm"
                      key={index}
                    >
                      <span className="wrap-anywhere">
                        {payment.name || t("payment")} ·{" "}
                        {answerDates(locale, payment.date, payment.date)}
                      </span>
                      <Amount
                        value={payment.amount}
                        currency={summary.currency}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              {answerRows(summary, expanded).map((row) => (
                <button
                  type="button"
                  className="hover:bg-muted/50 flex min-h-11 w-full flex-col gap-1 rounded-sm py-2 text-left text-sm focus-visible:ring-2"
                  key={row.key}
                  id={"answer-category-" + row.key}
                  onClick={() => {
                    lastButton.current = row.key;
                    setCategory(row.key);
                    heading.current?.focus();
                  }}
                >
                  <span className="flex w-full flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1 wrap-anywhere">
                      <span>{name(row)}</span>
                      <ChevronRight
                        aria-hidden
                        className="text-muted-foreground size-4"
                      />
                      <span className="sr-only">{t("details")}</span>
                    </span>
                    <Amount value={row.amount} currency={summary.currency} />
                  </span>
                  <span
                    aria-hidden
                    className="bg-muted h-1.5 w-full rounded-full"
                  >
                    <span
                      className="bg-primary block h-full rounded-full"
                      style={{ width: row.percent + "%" }}
                    />
                  </span>
                </button>
              ))}
              {summary.categories.length > 3 && (
                <Button
                  variant="link"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {t(expanded ? "less" : "more")}
                </Button>
              )}
            </>
          )}
          <div className="mt-2 flex flex-wrap justify-between gap-2 border-t pt-3 text-sm font-medium">
            {t("total")}
            <Amount
              value={selected?.amount ?? summary.total}
              currency={summary.currency}
            />
          </div>
        </div>
      )}
      {failed && retry}
      <div className="flex flex-wrap gap-2">
        {state === "waiting" && (
          <Link className={buttonVariants({ variant: "link" })} href="/reports">
            {t("history")}
          </Link>
        )}
        {selected?.key === "-1" && !hidden && (
          <Link
            className={buttonVariants({ variant: "link" })}
            href="/accounts/transactions"
          >
            {t("add")}
          </Link>
        )}
        {selected && (
          <Button
            variant="secondary"
            onClick={() => {
              setCategory(undefined);
              requestAnimationFrame(() =>
                document
                  .getElementById("answer-category-" + lastButton.current)
                  ?.focus(),
              );
            }}
          >
            {t("back")}
          </Button>
        )}
        {shown ? (
          <Button
            disabled={busy || state !== "answered"}
            onClick={() => action("close")}
          >
            {t("done")}
          </Button>
        ) : state === "ready" ? (
          !hidden && (
            <Button
              disabled={busy}
              onClick={() => {
                setReveal(true);
                track("in_app_nudge_interacted", {
                  action: "clicked",
                  nudge: "first_answer",
                });
              }}
            >
              {t("see")}
            </Button>
          )
        ) : state === "waiting" ? (
          <Link
            className={buttonVariants({ variant: "secondary" })}
            href="/accounts/transactions"
          >
            {t("add")}
          </Link>
        ) : (
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("retry")}
          </Button>
        )}
        {!shown && (state === "ready" || state === "waiting") && (
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() => action("snooze")}
          >
            {t("later")}
          </Button>
        )}
      </div>
    </Card>
  );
}
