"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { SettingsSection } from "@/components/settings/SettingsSection";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import { authClient } from "@/lib/auth/client";
import { useUser } from "@/lib/auth/user-context";

import TwoFactorAuth from "./Security/2FA";
import ChangePasswordForm from "./Security/ChangePasswordForm";
import MobilePairing from "./Security/MobilePairing";
import Passkeys from "./Security/Passkeys";

export default function Security() {
  const t = useTranslations();
  const user = useUser();
  // An API older than passkeys has no passkey endpoints to list.
  const passkeys = useConfirmedFeature((features) => features.passkey === true);

  // Whether the change-password section makes sense is gated by "does this user have a credential (email +
  // password) account", not by whether Google happens to be linked too — a
  // user can have both. Default to `true` (show the section) until the
  // linked accounts load, and on any lookup error: the safe failure mode is
  // an unused form for OAuth-only accounts, not hiding password management
  // from an account that has one.
  const [hasPasswordAccount, setHasPasswordAccount] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadAccounts() {
      const { data, error } = await authClient.listAccounts();
      if (cancelled || error || !data) return;
      setHasPasswordAccount(
        data.some((account) => account.providerId === "credential"),
      );
    }

    void loadAccounts();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div>
      {user && hasPasswordAccount && (
        <SettingsSection
          title={t("change-password")}
          description={t("security-password-description")}
        >
          <ChangePasswordForm />
        </SettingsSection>
      )}

      <SettingsSection
        title={t("mfa-title")}
        description={t("mfa-description")}
      >
        <TwoFactorAuth />
      </SettingsSection>

      {passkeys && <Passkeys />}

      <MobilePairing />

    </div>
  );
}
