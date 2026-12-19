"use client";

import { isAxiosError } from "axios";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { Heading, Text } from "@/components/ui/Typography";
import { Link } from "@/i18n/navigation";
import {
  type LegacyBankMigrationDecision,
  type LegacyBankMigrationReview,
  useCompleteLegacyBankMigration,
  useLegacyBankMigration,
  useLegacyBankMigrationOverview,
} from "@/lib/api/banking/useLegacyBankMigration";

export function LegacyBankMigration({ onReconnect }: { onReconnect: () => void }) {
  const t = useTranslations("legacy-bank-migration");
  const searchParams = useSearchParams();
  const key = Number(searchParams?.get("legacyBankMigration"));
  const { data } = useLegacyBankMigrationOverview();
  if (Number.isSafeInteger(key) && key > 0) {
    return <ReviewConnection key={key} connectionKey={key} onReconnect={onReconnect} />;
  }
  if (!data || (!data.legacyAccountCount && !data.pending.length)) return null;

  return (
    <section className="border-border flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="legacy-bank-migration-heading">
      <Heading id="legacy-bank-migration-heading" variant="h3">{t("title")}</Heading>
      <Text>{t("description")}</Text>
      {data.pending.map(({ bankName, connectionKey }) => (
        <Button key={connectionKey} asChild variant="outline" className="self-start">
          <Link href={`/settings?tab=connections&legacyBankMigration=${connectionKey}`}>{t("resume", { bank: bankName })}</Link>
        </Button>
      ))}
      <Button onClick={onReconnect} className="self-start">{t("reconnect")}</Button>
    </section>
  );
}

function ReviewConnection({ connectionKey, onReconnect }: { connectionKey: number; onReconnect: () => void }) {
  const t = useTranslations("legacy-bank-migration");
  const review = useLegacyBankMigration(connectionKey);
  const finish = useCompleteLegacyBankMigration(connectionKey);
  const staleReview = isAxiosError(finish.error) && finish.error.response?.status === 409;

  return (
    <section className="border-border flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="legacy-bank-review-heading">
      <Heading id="legacy-bank-review-heading" variant="h3">{review.data ? t("review-title", { bank: review.data.bankName }) : t("title")}</Heading>
      {finish.isSuccess || review.data?.status === "linked" ? (
        <div role="status" className="flex flex-col items-start gap-2">
          <Text>{t(finish.data?.accountsLinked === 0 ? "access-approved" : "finished")}</Text>
          <Button asChild variant="outline"><Link href="/settings?tab=connections">{t("back")}</Link></Button>
        </div>
      ) : review.isPending ? (
        <Spinner />
      ) : review.isError ? (
        <>
          <Text role="alert">{t("review-unavailable")}</Text>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void review.refetch()} variant="outline">{t("retry")}</Button>
            <Button onClick={onReconnect}>{t("reconnect")}</Button>
          </div>
        </>
      ) : (
        <>
          <Text>{t("review-description")}</Text>
          <ReviewChoices
            key={review.dataUpdatedAt}
            review={review.data}
            pending={finish.isPending}
            onConfirm={(decisions) => finish.mutate(decisions)}
          />
          {finish.isError ? (
            <div className="flex flex-col items-start gap-2" role="alert">
              <Text>{t(staleReview ? "review-changed" : "submit-error")}</Text>
              {staleReview ? <Button variant="outline" onClick={() => { finish.reset(); void review.refetch(); }}>{t("reload")}</Button> : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function ReviewChoices({ review, pending, onConfirm }: {
  review: LegacyBankMigrationReview;
  pending: boolean;
  onConfirm: (decisions: LegacyBankMigrationDecision[]) => void;
}) {
  const t = useTranslations("legacy-bank-migration");
  const locale = useLocale();
  const [choices, setChoices] = useState<Record<number, string>>({});
  const chosen = review.accounts.map((account, index) => choices[index] ?? String(account.suggestedAccountKey ?? ""));
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const linked = chosen.filter((value) => Number(value) > 0);
  const duplicate = new Set(linked).size !== linked.length;
  const decisions = review.accounts.flatMap((account, candidate): LegacyBankMigrationDecision[] => {
    const choice = chosen[candidate];
    if (choice === "skip" || choice === "add") return [{ action: choice, candidate }];
    const existing = account.candidates.find((row) => row.accountKey === Number(choice));
    return existing ? [{ action: "link", accountKey: existing.accountKey, candidate, historyThrough: existing.historyThrough }] : [];
  });
  const ready = decisions.length === review.accounts.length && decisions.some((decision) => decision.action !== "skip") && !duplicate;

  return (
    <form className="flex flex-col items-start gap-4" onSubmit={(event) => {
      event.preventDefault();
      if (ready && !pending) onConfirm(decisions);
    }}>
      {review.accounts.map((account, index) => {
        const exact = account.candidates.filter((candidate) => candidate.sameIban);
        const options = exact.length ? exact : account.candidates;
        const selected = options.find((candidate) => candidate.accountKey === Number(chosen[index]));
        return (
          <div key={index} className="flex w-full flex-col gap-1">
            <label htmlFor={`legacy-incoming-${index}`} className="text-sm font-medium">
              {account.name ?? t("bank-account", { number: index + 1 })} · {account.currency}{account.lastFour ? ` · •••• ${account.lastFour}` : ""}
            </label>
            <Select
              disabled={pending}
              onValueChange={(value) => setChoices((current) => ({ ...current, [index]: value }))}
              value={chosen[index]}
            >
              <SelectTrigger
                aria-describedby={selected?.historyThrough ? `legacy-history-${index}` : undefined}
                id={`legacy-incoming-${index}`}
              >
                <SelectValue placeholder={t("choose")} />
              </SelectTrigger>
              <SelectContent>
                {options.map((candidate) => (
                  <SelectItem key={candidate.accountKey} value={String(candidate.accountKey)}>
                    {t("link-existing", { account: candidate.accountName ?? t("unnamed-account") })}{candidate.lastFour ? ` · •••• ${candidate.lastFour}` : ""}
                  </SelectItem>
                ))}
                {exact.length === 0 ? <SelectItem value="add">{t("add-new")}</SelectItem> : null}
                <SelectItem value="skip">{t("skip")}</SelectItem>
              </SelectContent>
            </Select>
            {selected?.historyThrough ? (
              <Text id={`legacy-history-${index}`} variant="mutedText" className="text-sm">{t("history-through", { date: dates.format(new Date(selected.historyThrough)) })}</Text>
            ) : null}
          </div>
        );
      })}
      <Text variant="mutedText" className="text-sm">{t("missing-history")}</Text>
      {duplicate ? <Text role="alert">{t("duplicate-choice")}</Text> : null}
      <Button type="submit" disabled={!ready || pending}>{t(pending ? "connecting" : "confirm")}</Button>
    </form>
  );
}
