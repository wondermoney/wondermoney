"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { SettingsSection } from "@/components/settings/SettingsSection";
import { useConfirmedFeature, useFeature } from "@/lib/api/instance/useInstance";
import { useIsDemoProfile } from "@/lib/api/user/useProfile";
import { authClient } from "@/lib/auth/client";
import { useUser } from "@/lib/auth/user-context";

import TwoFactorAuth, { type TwoFactorBlocked } from "./Security/2FA";
import ChangePasswordForm from "./Security/ChangePasswordForm";
import MobilePairing from "./Security/MobilePairing";
import Passkeys from "./Security/Passkeys";

export default function Security() {
  const t = useTranslations();
  const user = useUser();
  // An API older than passkeys has no passkey endpoints to list.
  const passkeys = useConfirmedFeature((features) => features.passkey === true);

  const isDemo = useIsDemoProfile();
  // Off only once the server says so (`OIDC_ONLY`): then nobody here can set a password.
  const passwordSignIn = useFeature(
    (features) => features.passwordSignIn !== false,
  );

  // Whether the change-password section makes sense is gated by "does this user have a credential (email +
  // password) account", not by whether Google happens to be linked too — a
  // user can have both. Default to `true` (show the section) until the
  // linked accounts load, and on any lookup error: the safe failure mode is
  // an unused form for OAuth-only accounts, not hiding password management
  // from an account that has one. Turning two-factor on takes the password too,
  // so the same answer decides whether that is offered or explained.
  const [hasPasswordAccount, setHasPasswordAccount] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadAccounts() {
      const result = await authClient.listAccounts().catch(() => null);
      if (cancelled || !result?.data || result.error) return;
      setHasPasswordAccount(
        result.data.some((account) => account.providerId === "credential"),
      );
    }

    void loadAccounts();

    return () => {
      cancelled = true;
    };
  }, []);

  const twoFactorBlocked: TwoFactorBlocked | null = isDemo
    ? "demo"
    : hasPasswordAccount
      ? null
      : passwordSignIn
        ? "no-password"
        : "no-password-sso";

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
        <TwoFactorAuth blocked={twoFactorBlocked} />
      </SettingsSection>

      {passkeys && <Passkeys />}

      <MobilePairing />

    </div>
  );
}
