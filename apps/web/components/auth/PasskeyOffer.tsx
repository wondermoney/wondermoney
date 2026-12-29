"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { PasskeyCodeField } from "@/components/auth/PasskeyCodeField";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import {
  clearPasskeyOfferPending,
  isPasskeyOfferDone,
  isPasskeyOfferPending,
  markPasskeyOfferDone,
} from "@/lib/auth/passkey-offer";
import {
  addPasskeyErrorKey,
  browserSupportsPasskeys,
  passkeyCodeProblem,
  useAddPasskey,
  usePasskeys,
  useTwoFactorEnabled,
} from "@/lib/auth/passkeys";
import { useUser } from "@/lib/auth/user-context";

// The mark only changes in this tab through the functions below, which re-render anyway.
const subscribeNothing = () => () => {};

/**
 * Offers once, right after a password sign-in, to add a passkey: only when the server and the
 * browser support passkeys, the account has none yet, and it has not answered the offer in
 * this browser before. Adding one or choosing "Not now" ends the offer for good. An account with
 * two-factor on adds one with its authenticator code, typed into the offer.
 */
export default function PasskeyOffer() {
  const user = useUser();
  const serverSupportsPasskeys = useConfirmedFeature(
    (features) => features.passkey === true,
  );
  const pending = useSyncExternalStore(
    subscribeNothing,
    isPasskeyOfferPending,
    () => false,
  );
  const [answered, setAnswered] = useState(false);

  const applies =
    pending &&
    serverSupportsPasskeys &&
    user !== null &&
    browserSupportsPasskeys() &&
    !isPasskeyOfferDone(user.id);
  const { data: passkeys } = usePasskeys({ enabled: applies });

  const hasPasskey = passkeys !== undefined && passkeys.length > 0;
  const open = applies && !answered && passkeys !== undefined && !hasPasskey;

  // Not for this account (it has a passkey, the browser has no support, it answered before):
  // drop the mark so a later page does not offer it either. Waits for the instance and the
  // session, which arrive after the first render.
  const settledWithoutOffer =
    pending &&
    serverSupportsPasskeys &&
    user !== null &&
    (!applies || hasPasskey);
  useEffect(() => {
    if (settledWithoutOffer) clearPasskeyOfferPending();
  }, [settledWithoutOffer]);

  const finish = () => {
    if (user) markPasskeyOfferDone(user.id);
    clearPasskeyOfferPending();
    setAnswered(true);
  };

  return open ? <PasskeyOfferDialog onDone={finish} /> : null;
}

function PasskeyOfferDialog({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const id = useId();
  const add = useAddPasskey();
  const twoFactorEnabled = useTwoFactorEnabled();
  const [codeAsked, setCodeAsked] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const needsCode = twoFactorEnabled || codeAsked;

  useTrackNudgeShown("passkey_offer", true);

  const onDismiss = () => {
    track("in_app_nudge_interacted", {
      action: "dismissed",
      nudge: "passkey_offer",
    });
    onDone();
  };

  const onAdd = async () => {
    track("in_app_nudge_interacted", {
      action: "clicked",
      nudge: "passkey_offer",
    });
    const code = needsCode ? totpCode.trim() : undefined;
    // The code is used once: whatever the answer, the next attempt asks for a fresh one.
    setTotpCode("");
    try {
      await add.mutateAsync(code);
      toast.success(t("passkeys-added"));
      onDone();
    } catch (error) {
      if (passkeyCodeProblem(error) === "required") setCodeAsked(true);
      const key = addPasskeyErrorKey(error);
      if (key) toast.error(t(key));
    }
  };

  return (
    <DrawerDialog
      open
      onOpenChange={(next) => !next && onDismiss()}
      title={t("passkeys-offer-title")}
      description={t("passkeys-offer-description")}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onDismiss}>
            {t("passkeys-offer-dismiss")}
          </Button>
          <Button
            type="submit"
            form={`${id}-offer`}
            loading={add.isPending}
            disabled={add.isPending || (needsCode && !totpCode.trim())}
          >
            {t("passkeys-offer-add")}
          </Button>
        </>
      }
    >
      <form
        id={`${id}-offer`}
        onSubmit={(event) => {
          event.preventDefault();
          void onAdd();
        }}
      >
        {needsCode ? (
          <PasskeyCodeField
            id={`${id}-totp`}
            value={totpCode}
            onChange={setTotpCode}
          />
        ) : null}
      </form>
    </DrawerDialog>
  );
}
