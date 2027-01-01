"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { usePostHog } from "posthog-js/react";
import { useId, useState } from "react";

import { useInstanceName } from "@/components/instance/InstanceNameProvider";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import { Text } from "@/components/ui/Typography";
import { getApiErrorCode } from "@/lib/api/errors";
import useDeleteUserAccount from "@/lib/api/user/useDeleteUserAccount";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { authClient } from "@/lib/auth/client";
import { signOutOnPurpose } from "@/lib/auth/sign-out-state";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";

/**
 * The API gates account deletion on a session from the last 24 hours (`SENSITIVE_SESSION_MAX_AGE_MS`).
 * Checking at 23 hours offers "Sign in again" up front; unknown timestamps read as fresh and the
 * server stays authoritative (`session_not_fresh`).
 */
const FRESH_SESSION_MAX_AGE_MS = 23 * 60 * 60 * 1000;

function isSessionFresh(createdAt: Date | string | null | undefined): boolean {
  if (!createdAt) return true;
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created)) return true;
  return Date.now() - created <= FRESH_SESSION_MAX_AGE_MS;
}

type DeletionErrorKind = "generic" | "totp-required" | "invalid-totp";

export default function UserAccountDelete({
  isOpen,
  closeModal,
}: { isOpen: boolean; closeModal: () => void }) {
  const t = useTranslations();
  const instanceName = useInstanceName();
  const locale = useLocale();
  const id = useId();
  const queryClient = useQueryClient();
  const posthog = usePostHog();
  const notifyIfRateLimited = useRateLimitToast();
  const deleteUserAccountMutation = useDeleteUserAccount();
  const { data: session } = authClient.useSession();
  const sessionFresh = isSessionFresh(session?.session?.createdAt);
  const twoFactorEnabled = Boolean(session?.user?.twoFactorEnabled);

  const [totpCode, setTotpCode] = useState("");
  const [totpAsked, setTotpAsked] = useState(false);
  const [staleSession, setStaleSession] = useState(false);
  const [deletionError, setDeletionError] = useState<DeletionErrorKind | null>(
    null,
  );
  const [isProcessingDeletion, setIsProcessingDeletion] = useState(false);
  const isDeleting =
    isProcessingDeletion || deleteUserAccountMutation.isPending;

  const needsSignIn = !sessionFresh || staleSession;
  const showTotp = twoFactorEnabled || totpAsked;

  // Clear a previous failure or code each time the dialog opens.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setTotpCode("");
      setTotpAsked(false);
      setStaleSession(false);
      setDeletionError(null);
    }
  }

  const onSignInAgain = async () => {
    const next = `${window.location.pathname}${window.location.search}`;
    await signOutOnPurpose().catch(() => undefined);
    const login = new URL(`/${locale}/auth/login`, window.location.origin);
    login.searchParams.set("next", next);
    window.location.assign(login.toString());
  };

  const onDeleteClickHandler = async () => {
    setIsProcessingDeletion(true);
    setDeletionError(null);
    // The code is used once: whatever the answer, the next attempt asks for a fresh one.
    const code = totpCode.trim();
    setTotpCode("");
    let didNavigateAway = false;

    try {
      await deleteUserAccountMutation.mutateAsync(
        code ? { totpCode: code } : {},
      );

      await queryClient.cancelQueries();
      queryClient.clear();

      // Best-effort: the account is already deleted server-side at this
      // point, so a sign-out failure here is just a client-side cookie
      // cleanup hiccup, not a reason to block navigation or report a
      // deletion error.
      await signOutOnPurpose().catch((signOutError: unknown) => {
        console.error(
          "Error signing out after deleting WonderMoney account",
          signOutError,
        );
      });

      posthog.reset();
      didNavigateAway = true;
      // A full page load, so Back cannot restore a page from the router cache.
      window.location.assign(
        new URL(`/${locale}/auth/login`, window.location.origin).toString(),
      );
    } catch (error) {
      if (notifyIfRateLimited(error)) return;
      const errorCode = getApiErrorCode(error);
      if (errorCode === "session_not_fresh") {
        setStaleSession(true);
        return;
      }
      if (errorCode === "totp_required") {
        setTotpAsked(true);
        setDeletionError("totp-required");
        return;
      }
      if (errorCode === "invalid_totp") {
        setTotpAsked(true);
        setDeletionError("invalid-totp");
        return;
      }
      console.error("Error deleting WonderMoney account", error);
      setDeletionError("generic");
    } finally {
      if (!didNavigateAway) {
        setIsProcessingDeletion(false);
      }
    }
  };

  const errorMessage =
    deletionError === "totp-required"
      ? t("delete-wondermoney-account-error-totp-required")
      : deletionError === "invalid-totp"
        ? t("delete-wondermoney-account-error-invalid-totp")
        : deletionError === "generic"
          ? t("delete-wondermoney-account-error", { instanceName })
          : null;

  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isDeleting) {
          closeModal();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("delete-wondermoney-account-confirm", { instanceName })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("delete-wondermoney-account-description", { instanceName })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {needsSignIn ? (
          <Text variant="mutedText" className="text-sm">
            {t("delete-wondermoney-account-sign-in-again")}
          </Text>
        ) : showTotp ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-delete-totp`}>
              {t("delete-wondermoney-account-totp")}
            </Label>
            <Input
              id={`${id}-delete-totp`}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              maxLength={6}
              className="font-mono sm:max-w-40"
              onChange={(event) => setTotpCode(event.target.value)}
            />
          </div>
        ) : null}
        {errorMessage && !needsSignIn ? (
          <Alert variant="destructive" className="text-sm">
            {errorMessage}
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>
            {t("cancel")}
          </AlertDialogCancel>
          {needsSignIn ? (
            <Button type="button" onClick={() => void onSignInAgain()}>
              {t("delete-wondermoney-account-sign-in-again-action")}
            </Button>
          ) : (
            <Button
              variant="destructive"
              loading={isDeleting}
              disabled={isDeleting}
              onClick={(e) => {
                e.stopPropagation();
                void onDeleteClickHandler();
              }}
            >
              {isDeleting
                ? t("deleting-account")
                : t("delete-wondermoney-account-confirm", { instanceName })}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
