import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import { INTL_LOCALE } from "../format";
import type { TransactionalEmailLanguage } from "../types";

/** The accounts someone keeps by importing statements that do not have the month that ended. */
export interface ImportReminderEmailProps {
  /** At least one; each opens its own import. */
  accounts: { importUrl: string; name?: string }[];
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** The first day of the month to import, `yyyy-mm-dd`. */
  month: string;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the unsubscribe page for import reminders only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: (month: string) => string;
  /** One account: its name is in the sentence. */
  one: (account: string, month: string) => string;
  preheader: string;
  seldom: string;
  /** Several: their names follow, each a link. */
  several: (month: string) => string;
  subject: (month: string) => string;
  unnamed: string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (month) => `Time to import your ${month} statement`,
    preheader: "Keep the accounts you update by hand current.",
    heading: (month) => `${month} is over`,
    one: (account, month) => `"${account}" doesn't have the end of ${month} yet. Download the statement from your bank and import it to bring the account up to date.`,
    several: (month) => `These accounts don't have the end of ${month} yet. Download each statement from your bank, then choose the account to import it:`,
    seldom: "We send this at most once a month, and stop after two reminders with no import.",
    cta: "Import the statement",
    footer: (brand) => `You're receiving this because you import statements into ${brand}.`,
    unnamed: "Account without a name",
    unsubscribe: "Unsubscribe from import reminders",
  },
  pt: {
    subject: (month) => `Está na altura de importar o extrato de ${month}`,
    preheader: "Mantém em dia as contas que atualizas à mão.",
    heading: (month) => `O mês de ${month} terminou`,
    one: (account, month) => `A conta "${account}" ainda não tem o fim de ${month}. Descarrega o extrato do teu banco e importa-o para pores a conta em dia.`,
    several: (month) => `Estas contas ainda não têm o fim de ${month}. Descarrega cada extrato do teu banco e escolhe a conta para o importares:`,
    seldom: "Enviamos este email, no máximo, uma vez por mês e paramos depois de dois lembretes sem nenhuma importação.",
    cta: "Importar o extrato",
    footer: (brand) => `Recebes este email porque importas extratos para o ${brand}.`,
    unnamed: "Conta sem nome",
    unsubscribe: "Deixar de receber lembretes de importação",
  },
  es: {
    subject: (month) => `Es hora de importar el extracto de ${month}`,
    preheader: "Mantén al día las cuentas que actualizas a mano.",
    heading: (month) => `El mes de ${month} ha terminado`,
    one: (account, month) => `La cuenta "${account}" todavía no tiene el final de ${month}. Descarga el extracto de tu banco e impórtalo para ponerla al día.`,
    several: (month) => `Estas cuentas todavía no tienen el final de ${month}. Descarga cada extracto de tu banco y elige la cuenta para importarlo:`,
    seldom: "Enviamos este correo como máximo una vez al mes y paramos tras dos recordatorios sin ninguna importación.",
    cta: "Importar el extracto",
    footer: (brand) => `Recibes este correo porque importas extractos en ${brand}.`,
    unnamed: "Cuenta sin nombre",
    unsubscribe: "Dejar de recibir recordatorios de importación",
  },
  it: {
    subject: (month) => `È ora di importare l'estratto conto di ${month}`,
    preheader: "Tieni aggiornati i conti che gestisci a mano.",
    heading: (month) => `Il mese di ${month} è finito`,
    one: (account, month) => `Il conto "${account}" non ha ancora la fine di ${month}. Scarica l'estratto conto dalla tua banca e importalo per aggiornarlo.`,
    several: (month) => `Questi conti non hanno ancora la fine di ${month}. Scarica ogni estratto conto dalla tua banca e scegli il conto in cui importarlo:`,
    seldom: "Inviamo questa email al massimo una volta al mese e ci fermiamo dopo due promemoria senza nessuna importazione.",
    cta: "Importa l'estratto conto",
    footer: (brand) => `Ricevi questa email perché importi estratti conto in ${brand}.`,
    unnamed: "Conto senza nome",
    unsubscribe: "Annulla l'iscrizione ai promemoria di importazione",
  },
};

const monthName = ({ language, month }: Pick<ImportReminderEmailProps, "language" | "month">) =>
  new Intl.DateTimeFormat(INTL_LOCALE[language], { month: "long", timeZone: "UTC" }).format(new Date(`${month}T00:00:00Z`));

export const getImportReminderSubject = (props: Pick<ImportReminderEmailProps, "language" | "month">) => COPY[props.language].subject(monthName(props));
export const getImportReminderPreheader = (props: Pick<ImportReminderEmailProps, "language">) => COPY[props.language].preheader;

/**
 * Sent early in a month to someone who keeps accounts by importing statements: which ones do not
 * have the month that ended, each with a link that opens its import (one account gets a button).
 * The names stay out of the subject and the preheader, which a locked phone shows. Never an amount.
 * Notification mail with a category of its own.
 */
export default function ImportReminderEmail(props: ImportReminderEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const month = monthName(props);
  const accounts = props.accounts.map((account) => ({ href: campaignUrl(account.importUrl, "import_reminder"), label: account.name?.trim() || t.unnamed }));
  const only = accounts.length === 1 ? accounts[0] : undefined;

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading(month)}
      body={[only ? t.one(only.label, month) : t.several(month), t.seldom]}
      {...(only ? { ctaLabel: t.cta, ctaUrl: only.href } : { steps: accounts })}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
