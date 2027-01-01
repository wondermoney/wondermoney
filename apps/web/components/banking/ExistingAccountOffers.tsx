"use client";

import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import ReconnectCardQuestions from "@/components/banking/ReconnectCardQuestions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import {
  type ExistingAccountChoice,
  type ExistingAccountOffer,
  useDecideExistingAccountOffer,
  useExistingAccountOffers,
} from "@/lib/api/banking/useExistingAccountOffers";
import {
  isExistingAccountOfferConnectionEndedError,
  isExistingAccountUnavailableError,
} from "@/lib/api/errors";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

/**
 * Everything the person's bank links hold back for them to decide, shown
 * wherever a link comes back: the accounts another member already linked
 * (below), and the cards a Reconnect could not match for sure
 * (`ReconnectCardQuestions`). Renders nothing with nothing to decide.
 */
export default function ExistingAccountOffers({
  className,
}: {
  className?: string;
}) {
  return (
    <>
      <HouseholdAccountOffers className={className} />
      <ReconnectCardQuestions className={className} />
    </>
  );
}

/**
 * The accounts a bank link of the person's found already in the household,
 * linked by another member (a joint account), each with the choice the link
 * waits for: use the household's account, or add a separate copy on purpose.
 * Names the household's account and who linked it, nothing else of it. A
 * household viewer, who may not change anything, sees no choice.
 * Renders nothing while loading, on error, or with nothing to decide.
 */
function HouseholdAccountOffers({ className }: { className?: string }) {
  const t = useTranslations("existing-account-offers");
  const { data } = useExistingAccountOffers();
  const { canWrite } = useHouseholdWriteAccess();
  const offers = data?.offers ?? [];
  if (offers.length === 0) return null;

  return (
    <Alert role="status" className={className}>
      <Users className="size-4" aria-hidden="true" />
      <AlertTitle className="text-foreground">
        {t("title", { count: offers.length })}
      </AlertTitle>
      <AlertDescription className="text-muted-foreground flex flex-col gap-4 text-sm">
        <p>{t("description")}</p>
        <ul className="divide-border flex flex-col divide-y">
          {offers.map((offer) => (
            <OfferRow key={offer.offerId} offer={offer} canWrite={canWrite} />
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function OfferRow({
  offer,
  canWrite,
}: {
  offer: ExistingAccountOffer;
  canWrite: boolean;
}) {
  const t = useTranslations("existing-account-offers");
  const decide = useDecideExistingAccountOffer();
  const [pending, setPending] = useState<ExistingAccountChoice | null>(null);

  const member = offer.linkedBy.firstName?.trim() || t("another-member");
  const existing =
    offer.existingAccount.accountName?.trim() || t("unnamed-account");
  const yours = offer.sessionAccountName?.trim() || offer.institutionName;
  const choose = (choice: ExistingAccountChoice) => {
    setPending(choice);
    decide.mutate(
      { offerId: offer.offerId, choice },
      { onSettled: () => setPending(null) },
    );
  };

  return (
    <li className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
      <p className="text-foreground">
        {offer.ibanEnding
          ? t("offer-with-iban", {
              account: yours,
              bank: offer.institutionName,
              ending: offer.ibanEnding,
              existing,
              member,
            })
          : t("offer", {
              account: yours,
              bank: offer.institutionName,
              existing,
              member,
            })}
      </p>
      {!canWrite ? null : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              className="min-h-11"
              loading={pending === "use_existing"}
              disabled={pending !== null}
              onClick={() => choose("use_existing")}
            >
              {t("use-existing")}
            </Button>
            <Button
              variant="secondary"
              className="min-h-11"
              loading={pending === "add_separate"}
              disabled={pending !== null}
              onClick={() => choose("add_separate")}
            >
              {t("add-separate")}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">{t("choice-hint")}</p>
        </>
      )}
      {decide.isError ? (
        <p role="alert" className="text-destructive-text text-sm">
          {isExistingAccountUnavailableError(decide.error)
            ? t("unavailable")
            : isExistingAccountOfferConnectionEndedError(decide.error)
              ? t("connection-ended")
              : t("failed")}
        </p>
      ) : null}
    </li>
  );
}
