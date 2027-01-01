"use client";

import { useTranslations } from "next-intl";

import {
  choicesFor,
  everyoneHasMaximum,
  shareableMembers,
  type SharingChoice,
  type SharingState,
} from "@/lib/account/account-sharing";
import type {
  AccountMemberAccess,
  AccountShareMember,
  AccountSharesResponse,
} from "@/lib/api/account/useAccountShares";

import { Label } from "../ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";
import { Spinner } from "../ui/Spinner";
import { Switch } from "../ui/switch";

const CHOICE_LABEL = {
  hidden: "accountSharing.hidden",
  read: "accountSharing.can-view",
  write: "accountSharing.can-edit",
} as const satisfies Record<SharingChoice, string>;

const ACCESS_LABEL = {
  ...CHOICE_LABEL,
  owner: "accountSharing.owner",
} as const satisfies Record<AccountMemberAccess, string>;

/**
 * Who in the household sees the account and who can change it: one row per member, the
 * account owner first as "Owner", every other member Hidden, Can view or Can edit (a viewer
 * only the first two). Editable only for the account owner or the household owner
 * (`canManage`); anyone else sees the same list without the controls. Once everyone has their
 * maximum, a switch shares the account with people who join later too.
 */
export function AccountSharingField({
  shares,
  isLoading,
  isError,
  isOld,
  state,
  onChange,
  disabled,
}: {
  shares: AccountSharesResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  /** The list was kept from an earlier visit and is being read again: the choice may still change. */
  isOld: boolean;
  /** The control's state; null until `shares` has loaded. */
  state: SharingState | null;
  /** What the person just changed: one member's choice, or whether the account is private. */
  onChange: (edit: Partial<SharingState>) => void;
  disabled?: boolean;
}) {
  const t = useTranslations();

  const memberName = (member: AccountShareMember) =>
    [member.firstName, member.lastName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ") || t("accountSharing.unnamed-member");

  const body = () => {
    if (isLoading) {
      return (
        <div className="flex h-16 items-center justify-center">
          <Spinner size="small" />
        </div>
      );
    }
    if (isError || !shares || !state) {
      return (
        <p className="text-muted-foreground text-sm">
          {t("accountSharing.load-error")}
        </p>
      );
    }

    const editable = shares.canManage && !disabled;
    const others = shareableMembers(shares.members);

    // Nobody to share with: the plain private switch, and a word on why there is no list.
    if (others.length === 0 && shares.canManage) {
      return (
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <Label htmlFor="account-private">{t("private-account")}</Label>
              <p className="text-muted-foreground text-xs">
                {t("private-account-description")}
              </p>
            </div>
            <Switch
              id="account-private"
              checked={state.isPrivate}
              disabled={!editable}
              onCheckedChange={(isPrivate) => onChange({ isPrivate })}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {t("accountSharing.nobody-yet")}
          </p>
        </div>
      );
    }

    const canShareWithHousehold = everyoneHasMaximum(
      shares.members,
      state.choices,
    );
    const owners = shares.members.filter((member) => member.isAccountOwner);

    return (
      <div className="flex flex-col gap-3">
        <ul className="divide-border divide-y">
          {[...owners, ...others].map((member) => {
            const name = memberName(member);
            const selectId = `account-share-${member.appuserKey}`;
            return (
              <li
                key={member.appuserKey}
                className="flex min-h-14 items-center justify-between gap-4 py-2"
              >
                <div className="flex min-w-0 flex-col">
                  {editable && !member.isAccountOwner ? (
                    <label
                      htmlFor={selectId}
                      className="text-foreground truncate text-sm font-medium"
                    >
                      {name}
                    </label>
                  ) : (
                    <span className="text-foreground truncate text-sm font-medium">
                      {name}
                    </span>
                  )}
                  {/* The household role, which caps what a member can get. The account
                      owner's row says Owner on its right instead. */}
                  {member.isAccountOwner ? null : (
                    <span className="text-muted-foreground truncate text-xs">
                      {t(`household.roles.${member.role}`)}
                    </span>
                  )}
                </div>
                {member.isAccountOwner ? (
                  <span className="text-muted-foreground shrink-0 text-sm">
                    {t("accountSharing.owner")}
                  </span>
                ) : editable ? (
                  <Select
                    value={state.choices[member.appuserKey] ?? "hidden"}
                    onValueChange={(value) =>
                      onChange({
                        choices: {
                          [member.appuserKey]: value as SharingChoice,
                        },
                      })
                    }
                  >
                    <SelectTrigger
                      id={selectId}
                      aria-label={t("accountSharing.access-label", { name })}
                      className="h-11 w-36 shrink-0 sm:h-10"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {choicesFor(member).map((choice) => (
                        <SelectItem key={choice} value={choice}>
                          {t(CHOICE_LABEL[choice])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="text-foreground shrink-0 text-sm">
                    {t(ACCESS_LABEL[member.access])}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {shares.canManage && canShareWithHousehold ? (
          <div className="border-border flex items-start justify-between gap-4 border-t pt-3">
            <div className="space-y-1">
              <Label htmlFor="account-whole-household">
                {t("accountSharing.whole-household")}
              </Label>
              <p
                className="text-muted-foreground text-xs"
                id="account-whole-household-description"
              >
                {t("accountSharing.whole-household-description")}
              </p>
            </div>
            <Switch
              id="account-whole-household"
              aria-describedby="account-whole-household-description"
              checked={!state.isPrivate}
              disabled={!editable || isOld}
              onCheckedChange={(shared) => onChange({ isPrivate: !shared })}
            />
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          {!shares.canManage
            ? t("accountSharing.manager-only")
            : canShareWithHousehold && !state.isPrivate
              ? t("accountSharing.later-shared")
              : t("accountSharing.later-private")}
        </p>
      </div>
    );
  };

  return (
    <section
      aria-labelledby="account-sharing-heading"
      className="border-border mt-8 border-t pt-6"
    >
      <div className="mb-3 space-y-1">
        <h3
          id="account-sharing-heading"
          className="text-foreground text-sm font-medium"
        >
          {t("accountSharing.title")}
        </h3>
        <p className="text-muted-foreground text-xs">
          {t("accountSharing.description")}
        </p>
      </div>
      {body()}
    </section>
  );
}
