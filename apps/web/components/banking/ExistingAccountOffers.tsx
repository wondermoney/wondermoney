"use client";

import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import {
  type ExistingAccountChoice,
  type ExistingAccountOffer,
  useDecideExistingAccountOffer,
  useExistingAccountOffers,
} from "@/lib/api/banking/useExistingAccountOffers";
import { isExistingAccountUnavailableError } from "@/lib/api/errors";

/**
 * The accounts a bank link of the person's found already in the household,
 * linked by another member (a joint account), each with the choice the link
 * waits for: use the household's account, or add a separate copy on purpose.
 * Names the household's account and who linked it, nothing else of it.
 * Renders nothing while loading, on error, or with nothing to decide.
 */
export default function ExistingAccountOffers({
  className,
}: {
  className?: string;
}) {
  const t = useTranslations("existing-account-offers");
  const { data } = useExistingAccountOffers();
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
            <OfferRow key={offer.offerId} offer={offer} />
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function OfferRow({ offer }: { offer: ExistingAccountOffer }) {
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
      {decide.isError ? (
        <p role="alert" className="text-destructive-text text-sm">
          {isExistingAccountUnavailableError(decide.error)
            ? t("unavailable")
            : t("failed")}
        </p>
      ) : null}
    </li>
  );
}
