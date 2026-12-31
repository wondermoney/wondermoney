"use client";

import { isAxiosError } from "axios";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { SettingsHeading } from "@/components/settings/SettingsSection";
import DataLoadError from "@/components/ui/DataLoadError";
import { isDemoReadOnlyError } from "@/lib/api/errors";
import useUpdateProfileName, {
  type ProfileNameRequest,
} from "@/lib/api/user/useUpdateProfileName";
import useUserData, {
  type UserDataResponse,
} from "@/lib/api/user/useUserData";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { useUser } from "@/lib/auth/user-context";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/Label";

const NAME_MAX_LENGTH = 100;

/**
 * Profile settings.
 *
 * Was a Tailwind UI template stub that never got adapted: `py-16` of vertical
 * padding around a single read-only field, an `h2` (text-3xl) that rendered
 * larger than the page's own "Settings" `h1`, a third nested card around one
 * input, and ~60 lines of commented-out template markup for fields that do not
 * exist. Rebuilt to DESIGN.md § 4 spacing and § 9 density — the content starts
 * immediately instead of being announced.
 */
export default function Profile() {
  const t = useTranslations();
  const user = useUser();
  const { data: userData, error, isError, isLoading, refetch } = useUserData(user?.id, { enabled: !!user?.id });

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <SettingsHeading
        title={t("personal-information")}
        description={t("profile-name.helper")}
      />

      {isError && !userData ? (
        <DataLoadError error={error} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <p role="status" className="text-muted-foreground text-sm">{t("loading")}</p>
      ) : (
        <>
          {userData ? <NameForm userId={user?.id} saved={userData} /> : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">{t("email-address")}</Label>
            <Input
              autoComplete="email"
              id="email"
              name="email"
              readOnly
              type="email"
              value={userData?.emailAddress ?? ""}
            />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The person's name, as the phone app edits it: only a name that changed is sent, and one left
 * blank stays as it was, since the API cannot clear it.
 */
function NameForm({
  saved,
  userId,
}: {
  saved: Pick<UserDataResponse, "firstName" | "lastName">;
  userId: string | undefined;
}) {
  const t = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();
  const updateName = useUpdateProfileName(userId);
  // What the person typed, until it is saved; `null` shows the saved name.
  const [firstDraft, setFirstDraft] = useState<string | null>(null);
  const [lastDraft, setLastDraft] = useState<string | null>(null);

  const savedFirst = saved.firstName ?? "";
  const savedLast = saved.lastName ?? "";
  const firstName = (firstDraft ?? savedFirst).trim();
  const lastName = (lastDraft ?? savedLast).trim();
  const blank =
    (firstDraft !== null || lastDraft !== null) && !firstName && !lastName;
  // The API cannot clear a name, so an emptied field would otherwise be ignored without a word.
  const firstKept = !blank && !firstName && savedFirst.trim() !== "";
  const lastKept = !blank && !lastName && savedLast.trim() !== "";
  const changes: ProfileNameRequest = {
    ...(firstName && firstName !== savedFirst.trim() ? { firstName } : {}),
    ...(lastName && lastName !== savedLast.trim() ? { lastName } : {}),
  };
  const changed = Object.keys(changes).length > 0;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!changed || updateName.isPending) return;
    try {
      await updateName.mutateAsync(changes);
      setFirstDraft(null);
      setLastDraft(null);
      toast.success(t("profile-name.saved"));
    } catch (error) {
      if (notifyIfRateLimited(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(
        t(
          isAxiosError(error) && error.response?.status === 400
            ? "profile-name.invalid"
            : "server-error",
        ),
      );
    }
  };

  return (
    <form
      className="flex flex-col items-start gap-4"
      onSubmit={(event) => void onSubmit(event)}
    >
      <div className="grid w-full gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="first-name">{t("first-name")}</Label>
          <Input
            autoComplete="given-name"
            id="first-name"
            name="firstName"
            maxLength={NAME_MAX_LENGTH}
            aria-describedby={
              blank ? "name-blank" : firstKept ? "name-kept" : undefined
            }
            aria-invalid={blank}
            value={firstDraft ?? savedFirst}
            onChange={(event) => setFirstDraft(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="last-name">{t("last-name")}</Label>
          <Input
            autoComplete="family-name"
            id="last-name"
            name="lastName"
            maxLength={NAME_MAX_LENGTH}
            aria-describedby={
              blank ? "name-blank" : lastKept ? "name-kept" : undefined
            }
            aria-invalid={blank}
            value={lastDraft ?? savedLast}
            onChange={(event) => setLastDraft(event.target.value)}
          />
        </div>
      </div>
      {blank ? (
        <p
          id="name-blank"
          role="alert"
          className="text-destructive-text text-sm"
        >
          {t("profile-name.validation")}
        </p>
      ) : firstKept || lastKept ? (
        <p id="name-kept" role="status" className="text-muted-foreground text-sm">
          {t("profile-name.kept")}
        </p>
      ) : null}
      <Button type="submit" disabled={!changed} loading={updateName.isPending}>
        {t("save")}
      </Button>
    </form>
  );
}
