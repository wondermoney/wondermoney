import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import { frenchOfMonth, INTL_LOCALE } from "../format";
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
  /** One account that has no name. */
  oneUnnamed: (month: string) => string;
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
    one: (account, month) => `The ${month} statement for "${account}" hasn't been imported yet. Download it from your bank and import it to bring the account up to date.`,
    oneUnnamed: (month) => `The ${month} statement for one of your accounts hasn't been imported yet. Download it from your bank and import it to bring the account up to date.`,
    several: (month) => `The ${month} statements for these accounts haven't been imported yet. Download each one from your bank, then choose the account to import it:`,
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
    one: (account, month) => `O extrato de ${month} da conta "${account}" ainda não foi importado. Descarrega-o do teu banco e importa-o para pores a conta em dia.`,
    oneUnnamed: (month) => `O extrato de ${month} de uma das tuas contas ainda não foi importado. Descarrega-o do teu banco e importa-o para pores a conta em dia.`,
    several: (month) => `Os extratos de ${month} destas contas ainda não foram importados. Descarrega cada um do teu banco e escolhe a conta para o importares:`,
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
    one: (account, month) => `El extracto de ${month} de la cuenta "${account}" todavía no se ha importado. Descárgalo de tu banco e impórtalo para poner la cuenta al día.`,
    oneUnnamed: (month) => `El extracto de ${month} de una de tus cuentas todavía no se ha importado. Descárgalo de tu banco e impórtalo para poner la cuenta al día.`,
    several: (month) => `Los extractos de ${month} de estas cuentas todavía no se han importado. Descarga cada uno de tu banco y elige la cuenta para importarlo:`,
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
    one: (account, month) => `L'estratto conto di ${month} del conto "${account}" non è ancora stato importato. Scaricalo dalla tua banca e importalo per aggiornare il conto.`,
    oneUnnamed: (month) => `L'estratto conto di ${month} di uno dei tuoi conti non è ancora stato importato. Scaricalo dalla tua banca e importalo per aggiornare il conto.`,
    several: (month) => `Gli estratti conto di ${month} di questi conti non sono ancora stati importati. Scaricali dalla tua banca e scegli il conto in cui importare ciascuno:`,
    seldom: "Inviamo questa email al massimo una volta al mese e ci fermiamo dopo due promemoria senza nessuna importazione.",
    cta: "Importa l'estratto conto",
    footer: (brand) => `Ricevi questa email perché importi estratti conto in ${brand}.`,
    unnamed: "Conto senza nome",
    unsubscribe: "Annulla l'iscrizione ai promemoria di importazione",
  },
  fr: {
    subject: (month) => `C’est le moment d’importer votre relevé ${frenchOfMonth(month)}`,
    preheader: "Gardez à jour les comptes que vous suivez à la main.",
    heading: (month) => `Le mois ${frenchOfMonth(month)} est terminé`,
    one: (account, month) => `Le relevé ${frenchOfMonth(month)} du compte « ${account} » n’a pas encore été importé. Téléchargez-le sur le site de votre banque, puis importez-le pour mettre le compte à jour.`,
    oneUnnamed: (month) => `Le relevé ${frenchOfMonth(month)} de l’un de vos comptes n’a pas encore été importé. Téléchargez-le sur le site de votre banque, puis importez-le pour mettre le compte à jour.`,
    several: (month) => `Les relevés ${frenchOfMonth(month)} de ces comptes n’ont pas encore été importés. Téléchargez-les sur le site de votre banque, puis choisissez le compte où importer chacun :`,
    seldom: "Nous envoyons cet e-mail au plus une fois par mois, et nous arrêtons après deux rappels sans import.",
    cta: "Importer le relevé",
    footer: (brand) => `Vous recevez cet e-mail car vous importez des relevés dans ${brand}.`,
    unnamed: "Compte sans nom",
    unsubscribe: "Se désabonner des rappels d’import",
  },
  de: {
    subject: (month) => `Importieren Sie Ihren Kontoauszug für ${month}`,
    preheader: "Halten Sie Ihre manuell geführten Konten aktuell.",
    heading: (month) => `Der ${month} ist vorbei`,
    one: (account, month) => `Der Kontoauszug für ${month} zum Konto „${account}“ wurde noch nicht importiert. Laden Sie ihn bei Ihrer Bank herunter und importieren Sie ihn, um das Konto zu aktualisieren.`,
    oneUnnamed: (month) => `Der Kontoauszug für ${month} zu einem Ihrer Konten wurde noch nicht importiert. Laden Sie ihn bei Ihrer Bank herunter und importieren Sie ihn, um das Konto zu aktualisieren.`,
    several: (month) => `Für diese Konten wurden die Kontoauszüge für ${month} noch nicht importiert. Laden Sie die Dateien bei Ihrer Bank herunter und wählen Sie dann jeweils das Konto für den Import:`,
    seldom: "Wir senden diese E-Mail höchstens einmal im Monat und hören nach zwei Erinnerungen ohne Import auf.",
    cta: "Kontoauszug importieren",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie Kontoauszüge in ${brand} importieren.`,
    unnamed: "Konto ohne Namen",
    unsubscribe: "Erinnerungen an Importe abbestellen",
  },
};

const monthName = ({ language, month }: Pick<ImportReminderEmailProps, "language" | "month">) =>
  new Intl.DateTimeFormat(INTL_LOCALE[language], { month: "long", timeZone: "UTC" }).format(new Date(`${month}T00:00:00Z`));

export const getImportReminderSubject = (props: Pick<ImportReminderEmailProps, "language" | "month">) => COPY[props.language].subject(monthName(props));
export const getImportReminderPreheader = (props: Pick<ImportReminderEmailProps, "language">) => COPY[props.language].preheader;

/**
 * Sent early in a month to someone who keeps accounts by importing statements: which ones lack
 * the statement of the month that ended, each with a link that opens its import (one account gets a button).
 * The names stay out of the subject and the preheader, which a locked phone shows. Never an amount.
 * Notification mail with a category of its own.
 */
export default function ImportReminderEmail(props: ImportReminderEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const month = monthName(props);
  const accounts = props.accounts.map((account) => ({ href: campaignUrl(account.importUrl, "import_reminder"), name: account.name?.trim() }));
  const only = accounts.length === 1 ? accounts[0] : undefined;
  const sentence = only ? (only.name ? t.one(only.name, month) : t.oneUnnamed(month)) : t.several(month);

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading(month)}
      body={[sentence, t.seldom]}
      {...(only ? { ctaLabel: t.cta, ctaUrl: only.href } : { steps: accounts.map(({ href, name }) => ({ href, label: name || t.unnamed })) })}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
