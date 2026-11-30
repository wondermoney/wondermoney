"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { usePostHog } from "posthog-js/react";
import { useState } from "react";

import { useInstanceName } from "@/components/instance/InstanceNameProvider";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import useDeleteUserAccount from "@/lib/api/user/useDeleteUserAccount";
import { authClient } from "@/lib/auth/client";
import { markSignedOut } from "@/lib/auth/sign-out-state";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";

interface UserAccountDeleteProps {
  isOpen: boolean;
  closeModal: () => void;
}

export default function UserAccountDelete({
  isOpen,
  closeModal,
}: UserAccountDeleteProps) {
  const t = useTranslations();
  const instanceName = useInstanceName();
  const router = useRouter();
  const queryClient = useQueryClient();
  const posthog = usePostHog();
  const deleteUserAccountMutation = useDeleteUserAccount();
  const [hasDeletionError, setHasDeletionError] = useState(false);
  const [isProcessingDeletion, setIsProcessingDeletion] = useState(false);
  const isDeleting =
    isProcessingDeletion || deleteUserAccountMutation.isPending;

  // Clear a previous failure each time the dialog opens.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setHasDeletionError(false);
  }

  const onDeleteClickHandler = async () => {
    setIsProcessingDeletion(true);
    setHasDeletionError(false);
    let didNavigateAway = false;

    try {
      await deleteUserAccountMutation.mutateAsync();

      markSignedOut();
      await queryClient.cancelQueries();
      queryClient.clear();

      // Best-effort: the account is already deleted server-side at this
      // point, so a sign-out failure here is just a client-side cookie
      // cleanup hiccup, not a reason to block navigation or report a
      // deletion error.
      await authClient.signOut().catch((signOutError) => {
        console.error(
          "Error signing out after deleting WonderMoney account",
          signOutError,
        );
      });

      posthog.reset();
      didNavigateAway = true;
      router.push("/auth/login");
    } catch (error) {
      console.error("Error deleting WonderMoney account", error);
      setHasDeletionError(true);
    } finally {
      if (!didNavigateAway) {
        setIsProcessingDeletion(false);
      }
    }
  };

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
            <span className="block">
              {t("delete-wondermoney-account-description", { instanceName })}
            </span>
            {hasDeletionError && (
              <span className="text-destructive-text mt-3 block">
                {t("delete-wondermoney-account-error", { instanceName })}
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>
            {t("cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            loading={isDeleting}
            disabled={isDeleting}
            onClick={(e) => {
              e.stopPropagation();
              onDeleteClickHandler();
            }}
          >
            {isDeleting
              ? t("deleting-account")
              : t("delete-wondermoney-account-confirm", { instanceName })}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
