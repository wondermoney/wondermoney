"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";

import { PasskeyCodeField } from "@/components/auth/PasskeyCodeField";
import { SettingsSection } from "@/components/settings/SettingsSection";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import { Text } from "@/components/ui/Typography";
import {
  addPasskeyErrorKey,
  browserSupportsPasskeys,
  type Passkey,
  passkeyCodeProblem,
  passkeyLabel,
  useAddPasskey,
  useDeletePasskey,
  usePasskeys,
  useRenamePasskey,
  useTwoFactorEnabled,
} from "@/lib/auth/passkeys";
import { formatShortDateForLocale } from "@/lib/utils/formatDate";

/**
 * Settings > Security > Passkeys: the user's passkeys, with add, rename and delete. An account
 * with two-factor on adds one with its authenticator code, asked for in a dialog first.
 */
export default function Passkeys() {
  const t = useTranslations();
  const locale = useLocale();
  const id = useId();
  const { data: passkeys = [], isError, isLoading } = usePasskeys();
  const add = useAddPasskey();
  const rename = useRenamePasskey();
  const remove = useDeletePasskey();

  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<Passkey | null>(null);
  const twoFactorEnabled = useTwoFactorEnabled();
  // The API asked for a code this page did not know was needed (two-factor turned on elsewhere).
  const [codeAsked, setCodeAsked] = useState(false);
  const [askingCode, setAskingCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");

  const label = (passkey: Passkey) =>
    passkeyLabel(passkey) ?? t("passkeys-default-name");
  const supported = browserSupportsPasskeys();

  const addWith = async (code: string | undefined) => {
    // The code is used once: whatever the answer, the next attempt asks for a fresh one.
    setTotpCode("");
    try {
      await add.mutateAsync(code);
      toast.success(t("passkeys-added"));
      setAskingCode(false);
    } catch (error) {
      const problem = passkeyCodeProblem(error);
      if (problem === "required") setCodeAsked(true);
      // A wrong or missing code: ask again. Anything else ends this attempt.
      setAskingCode(problem === "invalid" || problem === "required");
      const key = addPasskeyErrorKey(error);
      if (key) toast.error(t(key));
    }
  };

  const onAdd = () => {
    if (twoFactorEnabled || codeAsked) setAskingCode(true);
    else void addWith(undefined);
  };

  const onRename = async () => {
    const name = newName.trim();
    if (!renaming || !name) return;
    try {
      await rename.mutateAsync({ id: renaming.id, name });
      toast.success(t("passkeys-renamed"));
      setRenaming(null);
    } catch {
      toast.error(t("passkeys-error-rename"));
    }
  };

  const onDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(t("passkeys-deleted"));
    } catch {
      toast.error(t("passkeys-error-delete"));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <SettingsSection
      title={t("passkeys-title")}
      description={t("passkeys-description")}
    >
      <div className="flex flex-col gap-4">
        {isLoading ? (
          <Text variant="mutedText">{t("passkeys-loading")}</Text>
        ) : isError ? (
          <Text variant="mutedText">{t("passkeys-error-load")}</Text>
        ) : passkeys.length === 0 ? (
          <Text variant="mutedText">{t("passkeys-empty")}</Text>
        ) : (
          <ul className="divide-border divide-y">
            {passkeys.map((passkey) => (
              <li
                key={passkey.id}
                className="flex flex-col gap-2 py-4 first:pt-0 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex flex-col gap-1">
                  <Text className="font-medium">{label(passkey)}</Text>
                  <Text variant="mutedText">
                    {t("passkeys-created-on", {
                      date: formatShortDateForLocale(passkey.createdAt, locale),
                    })}
                  </Text>
                  <Text variant="mutedText">
                    {passkey.lastUsedAt
                      ? t("passkeys-last-used", {
                          date: formatShortDateForLocale(
                            passkey.lastUsedAt,
                            locale,
                            {
                              withTime: true,
                            },
                          ),
                        })
                      : t("passkeys-never-used")}
                  </Text>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label={t("passkeys-rename-named", {
                      name: label(passkey),
                    })}
                    onClick={() => {
                      setNewName(passkey.name ?? "");
                      setRenaming(passkey);
                    }}
                  >
                    {t("passkeys-rename")}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    aria-label={t("passkeys-delete-named", {
                      name: label(passkey),
                    })}
                    onClick={() => setDeleting(passkey)}
                  >
                    {t("passkeys-delete")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {supported ? (
          <Button
            type="button"
            className="self-start"
            loading={add.isPending}
            disabled={add.isPending}
            onClick={onAdd}
          >
            {t("passkeys-add")}
          </Button>
        ) : (
          <Text variant="mutedText">{t("passkeys-unsupported")}</Text>
        )}
      </div>

      <DrawerDialog
        open={askingCode}
        onOpenChange={(open) => {
          if (open || add.isPending) return;
          setAskingCode(false);
          setTotpCode("");
        }}
        title={t("passkeys-add")}
        footer={
          <Button
            type="submit"
            form={`${id}-code`}
            loading={add.isPending}
            disabled={add.isPending || !totpCode.trim()}
          >
            {t("continue")}
          </Button>
        }
      >
        <form
          id={`${id}-code`}
          onSubmit={(event) => {
            event.preventDefault();
            const code = totpCode.trim();
            if (code) void addWith(code);
          }}
        >
          <PasskeyCodeField
            id={`${id}-totp`}
            value={totpCode}
            onChange={setTotpCode}
          />
        </form>
      </DrawerDialog>

      <DrawerDialog
        open={renaming !== null}
        onOpenChange={(open) => !open && setRenaming(null)}
        title={t("passkeys-rename-title")}
        footer={
          <Button
            type="submit"
            form={`${id}-rename`}
            loading={rename.isPending}
            disabled={rename.isPending || !newName.trim()}
          >
            {t("save")}
          </Button>
        }
      >
        <form
          id={`${id}-rename`}
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void onRename();
          }}
        >
          <Label htmlFor={`${id}-name`}>{t("passkeys-name")}</Label>
          <Input
            id={`${id}-name`}
            value={newName}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => setNewName(event.target.value)}
          />
        </form>
      </DrawerDialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("passkeys-delete-title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("passkeys-delete-description", {
                name: deleting ? label(deleting) : "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void onDelete()}>
              {t("passkeys-delete-confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
