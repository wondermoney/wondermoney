"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { SubmitHandler, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { accountAccessErrorKey } from "@/lib/account/access-error-messages";
import {
  type AccountEditSaved,
  refreshAfterAccountEdit,
} from "@/lib/account/account-edit-refresh";
import {
  initialOwnershipState,
  ownershipChanged,
  ownershipRequest,
  type OwnershipState,
} from "@/lib/account/account-ownership";
import {
  initialSharingState,
  sharesRequest,
  sharingChanged,
  type SharingChoice,
  type SharingState,
} from "@/lib/account/account-sharing";
import useAccountOwnership, {
  useUpdateAccountOwnership,
} from "@/lib/api/account/useAccountOwnership";
import type { CreditCardSettings } from "@/lib/api/account/useAccounts";
import useAccountShares, {
  useUpdateAccountShares,
} from "@/lib/api/account/useAccountShares";
import useEditAccount from "@/lib/api/account/useEditAccount";
import useUpdateCreditCard from "@/lib/api/account/useUpdateCreditCard";
import {
  API_ERROR_CODE,
  getApiErrorCode,
  isAnswerLost,
  isDemoReadOnlyError,
  isHouseholdReadOnlyError,
} from "@/lib/api/errors";
import { useHouseholdMembers } from "@/lib/household/useHouseholdMembers";
import { useUnansweredFields } from "@/lib/query/useUnansweredFields";
import { formatLocaleNumberInput, parseLocaleNumber } from "@/lib/utils/number";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "../ui/sheet";
import { Switch } from "../ui/switch";
import { AccountOwnershipField } from "./AccountOwnershipField";
import { AccountSharingField } from "./AccountSharingField";

interface AccountEditSheetProps {
  accountName: string;
  accountKey: number;
  isOpen: boolean;
  /** The caller owns the account (`myAccess` `owner`): only the owner may mark it joint. */
  isOwner?: boolean;
  /** Its spending counts as Shared. Only the owner of a multi-member household sees the switch. */
  isJoint?: boolean;
  /** The card's cycle and limit, or null when the account is not a credit card. */
  creditCard?: CreditCardSettings | null;
  /** Open a newly created account with the card settings expanded, before a cycle is saved. */
  startAsCreditCard?: boolean;
  /** Bank-connected and not a card yet: turning the card on changes the dates of its transactions. */
  cardChangesDates?: boolean;
  onOpenChange: (open: boolean) => void;
}

// The API trims the name and refuses a blank one; an account saved without a name starts empty here.
const buildFormSchema = (t: ReturnType<typeof useTranslations>) =>
  z.object({
    accountName: z
      .string()
      .trim()
      .min(1, t("account-name-required"))
      .max(100, t("max-characters", { max: 100 })),
    isJoint: z.boolean(),
  });

type FormSchema = z.infer<ReturnType<typeof buildFormSchema>>;

const dayOfMonth = (value: string): number | null => {
  if (!/^\d{1,2}$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 31 ? parsed : null;
};

const ACCESS_RANK: Record<SharingChoice, number> = {
  hidden: 0,
  read: 1,
  write: 2,
};

/** Mount it per use: it keeps the account as it was when the sheet opened. */
const AccountEditSheet: React.FC<AccountEditSheetProps> = ({
  accountName,
  accountKey,
  isOpen,
  isOwner = false,
  isJoint = false,
  creditCard = null,
  startAsCreditCard = false,
  cardChangesDates = false,
  onOpenChange,
}) => {
  const t = useTranslations();
  const locale = useLocale();
  const { members } = useHouseholdMembers();
  // Attribution only means something with someone to attribute to; the API also refuses it
  // (403 `account_owner_required`) from anyone but the owner.
  const canSetJoint = isOwner && members.length > 1;
  // What was saved when the sheet opened, or since by the sheet itself. Only what the person changed
  // from it is sent, whatever is read again meanwhile.
  const [savedAccount, setSavedAccount] = useState({ accountName, isJoint });
  const formSchema = useMemo(() => buildFormSchema(t), [t]);
  const methods = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: savedAccount,
  });
  const {
    handleSubmit,
    formState: { isSubmitting },
  } = methods;
  const editAccountMutation = useEditAccount();
  const updateCreditCard = useUpdateCreditCard();
  const qc = useQueryClient();
  const unanswered = useUnansweredFields<
    "accountName" | "card" | "isJoint" | "ownership" | "sharing"
  >();

  // Its own, so that it never replaces or clears the warning of another form.
  const unconfirmedToastId = `account-save-unconfirmed-${accountKey}`;

  // Who sees and edits the account: the newest list, which can replace an older cached one, with
  // what the person changed on it. Saved with the rest of the sheet.
  const sharesQuery = useAccountShares(accountKey, { enabled: isOpen });
  const updateShares = useUpdateAccountShares(accountKey);
  const shares = sharesQuery.data;
  const [sharingEdits, setSharingEdits] = useState<Partial<SharingState>>({});
  const sharingStart = shares ? initialSharingState(shares) : null;
  const sharing = sharingStart && {
    choices: { ...sharingStart.choices, ...sharingEdits.choices },
    isPrivate: sharingEdits.isPrivate ?? sharingStart.isPrivate,
  };
  // The list as it was before this sheet changed the sharing, whatever is read again after it.
  const [sharesBefore, setSharesBefore] = useState<typeof shares>();
  const changeSharing = (edit: Partial<SharingState>) =>
    setSharingEdits((current) => {
      const edits = {
        ...current,
        ...edit,
        choices: { ...current.choices, ...edit.choices },
      };
      if (!sharingStart || unanswered.has("sharing")) return edits;
      // No save of it is open: what is back as the list has it is no change, whatever the list says later.
      return {
        isPrivate:
          edits.isPrivate === sharingStart.isPrivate
            ? undefined
            : edits.isPrivate,
        choices: Object.fromEntries(
          Object.entries(edits.choices).filter(
            ([key, choice]) => choice !== sharingStart.choices[Number(key)],
          ),
        ),
      };
    });

  // Who owns what share, for each member's net worth. Only a household with someone to split
  // with shows it; saved with the rest of the sheet, after the sharing (a share needs access).
  const hasOtherMembers = members.length > 1;
  const ownershipQuery = useAccountOwnership(accountKey, {
    enabled: isOpen && hasOtherMembers,
  });
  const updateOwnership = useUpdateAccountOwnership(accountKey);
  const ownership = ownershipQuery.data;
  // As the sharing: the newest shares, unless the person changed the ones they saw (`seen`).
  const [ownershipEdit, setOwnershipEdit] = useState<{
    seen: OwnershipState;
    state: OwnershipState;
  } | null>(null);
  const ownershipStart = ownership ? initialOwnershipState(ownership) : null;
  const ownershipDiffers = (a: OwnershipState, b: OwnershipState) =>
    ownershipChanged(ownership?.members ?? [], a, b);
  const isOwnershipEdited =
    ownershipEdit !== null &&
    (unanswered.has("ownership") ||
      ownershipDiffers(ownershipEdit.seen, ownershipEdit.state));
  const ownershipState =
    ownershipEdit &&
    ownershipStart &&
    (isOwnershipEdited || !ownershipDiffers(ownershipStart, ownershipEdit.seen))
      ? ownershipEdit.state
      : ownershipStart;

  // A card cannot be un-marked: there is no endpoint that removes the cycle, and the account type
  // stays CREDIT_CARD. Once set, the toggle is checked and locked.
  const [isCreditCard, setIsCreditCard] = useState(startAsCreditCard || Boolean(creditCard));
  const [statementCloseDay, setStatementCloseDay] = useState(
    String(creditCard?.statementCloseDay ?? 1),
  );
  const [paymentDueDay, setPaymentDueDay] = useState(
    String(creditCard?.paymentDueDay ?? 1),
  );
  const [creditLimit, setCreditLimit] = useState(
    formatLocaleNumberInput(creditCard?.creditLimit, locale),
  );
  const [minimumPaymentPercent, setMinimumPaymentPercent] = useState(
    formatLocaleNumberInput(creditCard?.minimumPaymentPercent, locale),
  );
  const [savedCard, setSavedCard] = useState(creditCard);
  const [cardError, setCardError] = useState<string | null>(null);

  const readCreditCard = (): CreditCardSettings | null => {
    const close = dayOfMonth(statementCloseDay);
    const due = dayOfMonth(paymentDueDay);
    if (close === null || due === null) {
      setCardError(t("credit-card-day-invalid"));
      return null;
    }
    const limit = parseLocaleNumber(creditLimit, locale);
    if (creditLimit.trim() && (limit === null || limit < 0)) {
      setCardError(t("credit-card-limit-invalid"));
      return null;
    }
    const minimum = parseLocaleNumber(minimumPaymentPercent, locale);
    if (
      minimumPaymentPercent.trim() &&
      (minimum === null || minimum < 0 || minimum > 100)
    ) {
      setCardError(t("credit-card-minimum-invalid"));
      return null;
    }
    setCardError(null);
    return {
      statementCloseDay: close,
      paymentDueDay: due,
      creditLimit: limit,
      minimumPaymentPercent: minimum,
    };
  };

  const onSubmit: SubmitHandler<FormSchema> = async (data) => {
    const card = isCreditCard ? readCreditCard() : null;
    if (isCreditCard && !card) return;
    const ownershipCheck =
      ownership?.canManage &&
      ownershipState &&
      ownershipStart &&
      (unanswered.has("ownership") ||
        ownershipDiffers(ownershipStart, ownershipState))
        ? ownershipRequest(ownership.members, ownershipState)
        : null;
    if (ownershipCheck && !ownershipCheck.ok) {
      toast.error(t("accountOwnership.save-invalid"));
      return;
    }
    const knownShares = sharesBefore ?? shares;
    // A private account is shared with the household only when this person raised someone's access,
    // never because someone else did or a member left.
    const choicesBefore =
      knownShares && initialSharingState(knownShares).choices;
    const staysPrivate =
      knownShares?.isPrivate &&
      !shares?.members.some(({ appuserKey }) => {
        const choice = sharingEdits.choices?.[appuserKey];
        return (
          choice &&
          ACCESS_RANK[choice] >
            ACCESS_RANK[choicesBefore?.[appuserKey] ?? "hidden"]
        );
      });
    const sharesBody =
      shares?.canManage &&
      sharing &&
      sharingStart &&
      (unanswered.has("sharing") ||
        sharingChanged(shares.members, sharingStart, sharing))
        ? sharesRequest(shares.members, sharing, staysPrivate)
        : null;
    // Sent only when it changed: who the spending belongs to moves every member total.
    const jointChanged =
      canSetJoint &&
      (data.isJoint !== savedAccount.isJoint || unanswered.has("isJoint"));
    const nameChanged =
      data.accountName !== savedAccount.accountName.trim() ||
      unanswered.has("accountName");
    let step: "account" | "ownership" | "sharing" = "account";
    // What went through or may have, even when a later step fails: refreshed once, in `finally`.
    const saved: AccountEditSaved = {
      account: false,
      cardCycle: false,
      joint: jointChanged,
      sharing: false,
      ownership: false,
    };
    const send = async (
      fields: Parameters<typeof unanswered.watch>[0],
      parts: Partial<AccountEditSaved>,
      save: () => Promise<unknown>,
    ) => {
      try {
        await unanswered.watch(fields, save);
      } catch (error) {
        if (isAnswerLost(error)) Object.assign(saved, parts);
        throw error;
      }
      Object.assign(saved, parts);
    };
    let answerLost = false;
    const saveCard = async () => {
      if (
        !card ||
        (savedCard &&
          !unanswered.has("card") &&
          card.statementCloseDay === savedCard.statementCloseDay &&
          card.paymentDueDay === savedCard.paymentDueDay &&
          card.creditLimit === savedCard.creditLimit &&
          card.minimumPaymentPercent === savedCard.minimumPaymentPercent)
      )
        return;
      const cardCycle =
        unanswered.has("card") ||
        card.statementCloseDay !== savedCard?.statementCloseDay ||
        card.paymentDueDay !== savedCard.paymentDueDay;
      await send(["card"], { cardCycle }, () =>
        updateCreditCard.mutateAsync({ accountKey, ...card }),
      );
      setSavedCard(card);
    };
    // A card whose last save got no answer may keep failing: the rest is still saved, and it is told
    // at the end. It goes first all the same, as the sharing can take away the right to change it.
    const cardMayFail = unanswered.has("card");
    let cardError: unknown;
    try {
      try {
        await saveCard();
      } catch (error) {
        if (!cardMayFail) throw error;
        cardError = error;
      }
      if (nameChanged || jointChanged) {
        const changes = {
          ...(nameChanged ? { accountName: data.accountName } : {}),
          ...(jointChanged ? { isJoint: data.isJoint } : {}),
        };
        await send(
          Object.keys(changes) as (keyof typeof changes)[],
          { account: true },
          () => editAccountMutation.mutateAsync({ accountKey, ...changes }),
        );
        setSavedAccount({
          accountName: data.accountName,
          isJoint: jointChanged ? data.isJoint : savedAccount.isJoint,
        });
      }
      if (sharesBody) {
        step = "sharing";
        await send(["sharing"], { sharing: true }, () =>
          updateShares.mutateAsync(sharesBody),
        );
        // Stored, and the list shows it: sent again it would undo what someone else changes next.
        setSharingEdits({});
      }
      if (ownershipCheck?.ok) {
        step = "ownership";
        await send(["ownership"], { ownership: true }, () =>
          updateOwnership.mutateAsync(ownershipCheck.body),
        );
        setOwnershipEdit(null);
      }
      if (cardError) {
        step = "account";
        throw cardError;
      }
      toast.dismiss(unconfirmedToastId);
      toast.success(t("account-updated"));
      onOpenChange(false);
    } catch (error) {
      if (isAnswerLost(error)) {
        answerLost = true;
        toast.warning(t("saveUnconfirmed.title"), {
          description: t("saveUnconfirmed.repeatable"),
          id: unconfirmedToastId,
        });
        return;
      }
      // A viewer's or a view-only member's refusal has its own toast (HouseholdReadOnlyNotifier).
      if (accountAccessErrorKey(error) || isHouseholdReadOnlyError(error))
        return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
        });
        return;
      }
      if (
        step === "ownership" &&
        getApiErrorCode(error) === API_ERROR_CODE.ACCOUNT_OWNERSHIP_INVALID
      ) {
        toast.error(t("accountOwnership.save-invalid"));
        return;
      }
      toast.error(
        t(
          step === "sharing"
            ? "accountSharing.save-error"
            : step === "ownership"
              ? "accountOwnership.save-error"
              : "account-update-error",
        ),
      );
    } finally {
      if (saved.sharing) setSharesBefore(knownShares);
      const refresh = refreshAfterAccountEdit(qc, accountKey, saved);
      // With the server down it keeps retrying, and the sheet can be saved again meanwhile.
      if (!answerLost) await refresh;
    }
  };

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent className="flex flex-col gap-0 px-0">
        <SheetHeader className="shrink-0 px-6">
          <SheetTitle>{t("edit-account")}</SheetTitle>
          <SheetDescription>{t("edit-account-description")}</SheetDescription>
        </SheetHeader>
        <Form {...methods}>
          <form
            className="min-h-0 overflow-y-auto overscroll-contain px-6 py-8"
            onSubmit={handleSubmit(onSubmit)}
            id="edit-account-sheet"
          >
            <FormField
              control={methods.control}
              name="accountName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("name")}</FormLabel>
                  <FormControl>
                    <Input placeholder={t("my-account")} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <AccountSharingField
              shares={shares}
              isLoading={sharesQuery.isLoading}
              isError={sharesQuery.isError}
              state={sharing}
              onChange={changeSharing}
              disabled={isSubmitting}
            />
            {canSetJoint && (
              <FormField
                control={methods.control}
                name="isJoint"
                render={({ field }) => (
                  <FormItem className="mt-6 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <FormLabel>{t("household.attribution.jointAccount")}</FormLabel>
                      <p className="text-muted-foreground text-xs">
                        {t("household.attribution.jointAccountDescription")}
                      </p>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={isSubmitting}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            )}

            {hasOtherMembers && (
              <AccountOwnershipField
                ownership={ownership}
                isLoading={ownershipQuery.isLoading}
                isError={ownershipQuery.isError}
                state={ownershipState}
                onChange={(state) =>
                  setOwnershipEdit((current) => ({
                    seen:
                      current && isOwnershipEdited
                        ? current.seen
                        : (ownershipStart ?? state),
                    state,
                  }))
                }
                disabled={isSubmitting}
              />
            )}
            <div className="border-border mt-8 border-t pt-6">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <FormLabel>{t("credit-card-account")}</FormLabel>
                  <p className="text-muted-foreground text-xs">
                    {t("credit-card-account-description")}
                  </p>
                </div>
                <Switch
                  aria-label={t("credit-card-account")}
                  checked={isCreditCard}
                  disabled={
                    Boolean(savedCard) || unanswered.has("card") || isSubmitting
                  }
                  onCheckedChange={setIsCreditCard}
                />
              </div>

              {isCreditCard && cardChangesDates && !savedCard && (
                <p className="text-muted-foreground mt-3 text-xs" role="status">
                  {t("credit-card-account-dates")}
                </p>
              )}

              {isCreditCard && (
                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <FormLabel required>{t("credit-card-close-day")}</FormLabel>
                    <Input
                      aria-label={t("credit-card-close-day")}
                      disabled={isSubmitting}
                      max={31}
                      min={1}
                      onChange={(event) =>
                        setStatementCloseDay(event.target.value)
                      }
                      type="number"
                      value={statementCloseDay}
                    />
                  </div>
                  <div className="space-y-2">
                    <FormLabel required>{t("credit-card-due-day")}</FormLabel>
                    <Input
                      aria-label={t("credit-card-due-day")}
                      disabled={isSubmitting}
                      max={31}
                      min={1}
                      onChange={(event) => setPaymentDueDay(event.target.value)}
                      type="number"
                      value={paymentDueDay}
                    />
                  </div>
                  <div className="space-y-2">
                    <FormLabel>{t("credit-card-limit")}</FormLabel>
                    <Input
                      aria-label={t("credit-card-limit")}
                      disabled={isSubmitting}
                      inputMode="decimal"
                      onChange={(event) => setCreditLimit(event.target.value)}
                      placeholder={t("credit-card-limit-placeholder")}
                      type="text"
                      value={creditLimit}
                    />
                  </div>
                  <div className="space-y-2">
                    <FormLabel>{t("credit-card-minimum-payment")}</FormLabel>
                    <Input
                      aria-label={t("credit-card-minimum-payment")}
                      disabled={isSubmitting}
                      inputMode="decimal"
                      onChange={(event) =>
                        setMinimumPaymentPercent(event.target.value)
                      }
                      placeholder={t("credit-card-minimum-payment-placeholder")}
                      type="text"
                      value={minimumPaymentPercent}
                    />
                  </div>
                  <p className="text-muted-foreground text-xs sm:col-span-2">
                    {t("credit-card-close-day-description")}
                  </p>
                  {cardError && (
                    <p className="text-destructive-text text-xs sm:col-span-2">
                      {cardError}
                    </p>
                  )}
                </div>
              )}
            </div>
          </form>
        </Form>
        <SheetFooter className="shrink-0 px-6">
          <Button
            type="submit"
            loading={isSubmitting}
            disabled={isSubmitting}
            form="edit-account-sheet"
          >
            {t("save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
};

export default AccountEditSheet;
