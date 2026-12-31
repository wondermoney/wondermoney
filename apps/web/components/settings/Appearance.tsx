"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { useTransition } from "react";
import { toast } from "sonner";

import { SettingsSection } from "@/components/settings/SettingsSection";
import { Label } from "@/components/ui/Label";
import { Switch } from "@/components/ui/switch";
import { usePathname } from "@/i18n/navigation";
import { useRouter } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import useUpdateAccountLanguage from "@/lib/api/user/useUpdateAccountLanguage";
import useUserData from "@/lib/api/user/useUserData";
import { useUser } from "@/lib/auth/user-context";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { useHydrated } from "@/lib/utils/useHydrated";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";
import { Text } from "../ui/Typography";
import PreviewFeatures from "./PreviewFeatures";

export default function Appearance() {
  const user = useUser();
  const { theme, setTheme } = useTheme();
  const { hidden, setHidden } = usePrivacyMode();
  const { data: userData } = useUserData(user?.id, { enabled: !!user?.id });
  const mounted = useHydrated();
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();
  const params = useParams();
  const accountLanguage = useUpdateAccountLanguage(user?.id);

  if (!mounted) {
    return null;
  }

  function onLocaleChange(newLocale: string) {
    // The account language follows the pick, so emails switch with the interface.
    accountLanguage.mutate(newLocale, {
      onError: () => toast.error(t("language-email-save-error")),
    });
    startTransition(() => {
      router.replace(
        // @ts-expect-error -- TypeScript will validate that only known `params`
        // are used in combination with a given `pathname`. Since the two will
        // always match for the current route, we can skip runtime checks.
        { pathname, params },
        { locale: newLocale },
      );
    });
  }

  return (
    <div>
      <SettingsSection
        title={t("appearance-title")}
        description={t("appearance-description")}
      >
        <div>
          <div className="grid grid-cols-1 gap-x-6 gap-y-8 sm:max-w-xl sm:grid-cols-6">
            <div className="col-span-full">
              <label
                htmlFor="theme"
                className="block text-sm leading-6 font-medium"
              >
                {t("theme")}
              </label>
              <div className="mt-2">
                <Select value={theme} onValueChange={setTheme}>
                  <SelectTrigger id="theme">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="system">
                      <div className="flex flex-row items-center gap-2">
                        <Monitor className="size-4" />
                        {t("system")}
                      </div>
                    </SelectItem>
                    <SelectItem value="light">
                      <div className="flex flex-row items-center gap-2">
                        <Sun className="size-4" />
                        {t("light")}
                      </div>
                    </SelectItem>
                    <SelectItem value="dark">
                      <div className="flex flex-row items-center gap-2">
                        <Moon className="size-4" />
                        {t("dark")}
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="col-span-full">
              <label className="block text-sm leading-6 font-medium">
                {t("language")}
              </label>
              <div className="mt-2">
                <Select
                  defaultValue={locale}
                  onValueChange={onLocaleChange}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("select-language")} />
                  </SelectTrigger>
                  <SelectContent>
                    {routing.locales.map((cur) => (
                      <SelectItem key={cur} value={cur}>
                        {t("locale", { locale: cur })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Text variant="mutedText" className="mt-2">
                {t("language-email-hint")}
              </Text>
            </div>

            <div className="col-span-full flex min-h-11 items-center justify-between gap-4">
              <div>
                <Label htmlFor="hide-amounts" className="cursor-pointer">
                  {t("privacy-mode.hide-amounts")}
                </Label>
                <Text
                  id="hide-amounts-hint"
                  variant="mutedText"
                  className="mt-2"
                >
                  {t("privacy-mode.shortcut-hint")}
                </Text>
              </div>
              <Switch
                id="hide-amounts"
                checked={hidden}
                onCheckedChange={setHidden}
                aria-describedby="hide-amounts-hint"
                aria-keyshortcuts="Shift+P"
              />
            </div>
          </div>
        </div>
      </SettingsSection>

      <PreviewFeatures />
    </div>
  );
}
