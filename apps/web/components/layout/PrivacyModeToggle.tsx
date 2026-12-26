"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { toast } from "sonner";

import {
  usePrivacyMode,
  usePrivacyModeShortcut,
} from "@/lib/privacy/usePrivacyMode";

export default function PrivacyModeToggle() {
  const t = useTranslations("privacy-mode");
  const { hidden, toggle } = usePrivacyMode();
  const label = hidden ? t("show-amounts") : t("hide-amounts");
  const Icon = hidden ? EyeOffIcon : EyeIcon;

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={hidden}
      aria-keyshortcuts="Shift+P"
      title={`${label} (${t("shortcut-hint")})`}
      aria-label={label}
      className="text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-ring flex size-11 items-center justify-center rounded-md transition-colors duration-[var(--duration-micro)] ease-out focus-visible:ring-2 focus-visible:outline-hidden motion-reduce:transition-none"
    >
      <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/**
 * Shift+P anywhere in the signed-in shell. A toast confirms the change, since
 * a keyboard toggle has no button under the pointer to show its new state.
 */
export function PrivacyModeShortcut() {
  const t = useTranslations("privacy-mode");
  const onToggle = useCallback(
    (hidden: boolean) => {
      toast(hidden ? t("amounts-hidden") : t("amounts-shown"), {
        id: "privacy-mode",
      });
    },
    [t],
  );
  usePrivacyModeShortcut(onToggle);
  return null;
}
