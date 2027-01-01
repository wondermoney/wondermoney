import { Fragment } from "react";
import { Hr, Link, Section, Text } from "react-email";

import { emailStyles } from "./email-styles.js";
import { BrandFooterLine } from "./Brand.js";
import type { TransactionalEmailLanguage } from "../types";

/**
 * What an email's footer says. Every email has one of two kinds, and each template supplies the
 * sentence saying why the person got it (and, for a notification, what the unsubscribe turns off):
 *
 * - `account`: mail about the account itself (verification, password reset, welcome, data export,
 *   API token expiry, bank setup link, household invite, account deleted). It is sent whatever the person's email preferences, so it
 *   carries no unsubscribe link, and the API sends no `List-Unsubscribe` header with it.
 * - `notification`: optional mail with its own switch in the notification settings (budget alerts,
 *   weekly insights, monthly story, bank connection alerts, bank recovery, card reminders, the
 *   activation nudges, the first-data email, the quiet email, the import reminder). Its
 *   unsubscribe link opens the web app's confirmation page, which turns off that kind of email
 *   only when its button is pressed; the API sends the same token in the one-click
 *   `List-Unsubscribe` header.
 */
export type EmailFooterContent =
  | {
      kind: "account";
      /** Why the person got this email, in the template's language. */
      reason: string;
      /** Absolute link to the settings, where the account has any; omitted when the reader cannot sign in. */
      settingsUrl?: string;
    }
  | {
      kind: "notification";
      /** Why the person got this email, in the template's language. */
      reason: string;
      /** Names the one kind of email the link turns off ("Unsubscribe from budget alerts"). */
      unsubscribeLabel: string;
      /** Absolute link to the unsubscribe page for this kind of email only. */
      unsubscribeUrl: string;
      /** Absolute link to the notification settings. */
      settingsUrl: string;
      /** Absolute link to the privacy policy. */
      privacyUrl?: string;
    };

export const FOOTER_COPY = {
  en: { settings: "Settings", notificationSettings: "Notification settings", privacy: "Privacy" },
  pt: { settings: "Definições", notificationSettings: "Definições de notificações", privacy: "Privacidade" },
  es: { settings: "Configuración", notificationSettings: "Ajustes de notificaciones", privacy: "Privacidad" },
  it: { settings: "Impostazioni", notificationSettings: "Impostazioni delle notifiche", privacy: "Privacy" },
  fr: { settings: "Réglages", notificationSettings: "Réglages des notifications", privacy: "Confidentialité" },
  de: { settings: "Einstellungen", notificationSettings: "Benachrichtigungseinstellungen", privacy: "Datenschutz" },
} as const satisfies Record<TransactionalEmailLanguage, Record<string, string>>;

const IN_ENGLISH: Partial<Record<TransactionalEmailLanguage, string>> = { de: "auf Englisch", fr: "en anglais", it: "in inglese" };

/**
 * The privacy policy exists in English, Portuguese and Spanish. Tell other readers when the link
 * points to the English page. A server's own policy may be in their language.
 */
const privacyLabel = (language: TransactionalEmailLanguage, url: string) => {
  const inEnglish = IN_ENGLISH[language];
  const { privacy } = FOOTER_COPY[language];
  if (!inEnglish) return privacy;
  const { origin, pathname } = new URL(url);
  const officialEnglish = origin === "https://docs.wonder.money" &&
    /^\/(?:it\/)?about\/privacy-policy\/?$/u.test(pathname);
  return officialEnglish || pathname.split("/").includes("en") ? `${privacy} (${inEnglish})` : privacy;
};

const TEXT = "m-0 font-sans text-[11px] leading-[18px] text-[#6b7280]";
const LINK = "text-[#6b7280] underline";

/** The one footer every email to an account holder ends with (team alerts have their own). */
export function EmailFooter({
  brandName,
  content,
  language,
}: {
  brandName: string;
  content: EmailFooterContent;
  language: TransactionalEmailLanguage;
}) {
  const t = FOOTER_COPY[language];
  const links: { href: string; label: string }[] =
    content.kind === "notification"
      ? [
          { href: content.unsubscribeUrl, label: content.unsubscribeLabel },
          { href: content.settingsUrl, label: t.notificationSettings },
          ...(content.privacyUrl ? [{ href: content.privacyUrl, label: privacyLabel(language, content.privacyUrl) }] : []),
        ]
      : content.settingsUrl
        ? [{ href: content.settingsUrl, label: t.settings }]
        : [];

  return (
    <Section className={emailStyles.footer}>
      <Text className={TEXT}>{content.reason}</Text>
      {links.length > 0 ? (
        <Text className={`${TEXT} mt-[4px]`}>
          {links.map((link, index) => (
            <Fragment key={index}>
              {index > 0 ? " · " : null}
              <Link href={link.href} className={LINK}>
                {link.label}
              </Link>
            </Fragment>
          ))}
        </Text>
      ) : null}
      <Hr className="my-[16px] border-[#e5e7eb]" />
      <BrandFooterLine brandName={brandName} />
    </Section>
  );
}
