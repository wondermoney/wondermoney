import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";

/**
 * Rescue email sent when a person's pending Enable Banking key lapses after 7 days without being
 * activated and the household still has no transactions or trades. Leads with importing a bank
 * statement when file storage is available, with starting a fresh bank key as the secondary
 * option (or primary when file storage is unavailable).
 */
export interface BankKeyLapseRescueEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  firstName?: string;
  /** Absolute link that opens the bank key setup wizard to create a fresh certificate. */
  freshKeyUrl: string;
  /** Absolute link that starts a statement import; omitted when the server has no file storage. */
  importUrl?: string;
  language: TransactionalEmailLanguage;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); adds the sentence inviting a reply.
   */
  replyEnabled?: boolean;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the unsubscribe page for tips to get started only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

interface OptionCopy {
  detail: string;
  label: string;
}

interface LeadCopy {
  cta: string;
  heading: string;
  intro: (brand: string) => string;
  preheader: string;
}

interface LanguageCopy {
  footer: (brand: string) => string;
  freshKey: OptionCopy;
  importStatement: OptionCopy;
  noImport: LeadCopy;
  reply: string;
  subject: string;
  unsubscribe: string;
  withImport: LeadCopy;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: "Your pending bank key expired",
    withImport: {
      preheader: "Import a statement without a key, or start a fresh one anytime.",
      heading: "Your pending bank key expired",
      intro: (brand) => `The Enable Banking key you created in ${brand} expired after 7 days without activation. You can still import your transactions without a key.`,
      cta: "Import a statement",
    },
    noImport: {
      preheader: "Generate a new certificate when you’re ready to connect your bank.",
      heading: "Your pending bank key expired",
      intro: (brand) => `The Enable Banking key you created in ${brand} expired after 7 days without activation. You can generate a new certificate whenever you’re ready to connect your bank.`,
      cta: "Start a fresh bank key",
    },
    importStatement: {
      label: "Import a bank statement",
      detail: "Download a CSV statement from your bank and upload it to your account.",
    },
    freshKey: {
      label: "Start a fresh bank key",
      detail: "Generate a new certificate and register it in Enable Banking when you're ready for automatic bank sync.",
    },
    reply: "If you need help with Enable Banking, reply to this email and tell us where you got stuck.",
    footer: (brand) => `You're receiving this because a pending bank key in your ${brand} account expired before any transactions were added.`,
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    subject: "A tua chave bancária pendente expirou",
    withImport: {
      preheader: "Importa um extrato sem chave, ou cria uma nova quando quiseres.",
      heading: "A tua chave bancária pendente expirou",
      intro: (brand) => `A chave da Enable Banking que criaste no ${brand} expirou ao fim de 7 dias sem ativação. Podes importar as tuas transações sem chave.`,
      cta: "Importar um extrato",
    },
    noImport: {
      preheader: "Cria uma nova chave bancária quando quiseres ligar o banco.",
      heading: "A tua chave bancária pendente expirou",
      intro: (brand) => `A chave da Enable Banking que criaste no ${brand} expirou ao fim de 7 dias sem ativação. Podes gerar um novo certificado quando quiseres ligar o teu banco.`,
      cta: "Criar uma nova chave bancária",
    },
    importStatement: {
      label: "Importar um extrato bancário",
      detail: "Descarrega um extrato em CSV do teu banco e carrega-o na tua conta.",
    },
    freshKey: {
      label: "Criar uma nova chave bancária",
      detail: "Gera um novo certificado e regista-o na Enable Banking quando quiseres sincronização automática.",
    },
    reply: "Se precisares de ajuda com a Enable Banking, responde a este email e diz-nos onde tiveste dificuldades.",
    footer: (brand) => `Recebes este email porque uma chave bancária pendente na tua conta ${brand} expirou antes de serem adicionadas transações.`,
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    subject: "Tu clave bancaria pendiente ha caducado",
    withImport: {
      preheader: "Importa un extracto sin clave, o genera una nueva cuando quieras.",
      heading: "Tu clave bancaria pendiente ha caducado",
      intro: (brand) => `La clave de Enable Banking que creaste en ${brand} ha caducado tras 7 días sin activarse. Puedes importar tus transacciones sin clave.`,
      cta: "Importar un extracto",
    },
    noImport: {
      preheader: "Genera una nueva clave bancaria cuando quieras conectar tu banco.",
      heading: "Tu clave bancaria pendiente ha caducado",
      intro: (brand) => `La clave de Enable Banking que creaste en ${brand} ha caducado tras 7 días sin activarse. Puedes generar un certificado nuevo cuando quieras conectar tu banco.`,
      cta: "Crear una clave bancaria nueva",
    },
    importStatement: {
      label: "Importar un extracto bancario",
      detail: "Descarga un extracto en CSV de tu banco y súbelo a tu cuenta.",
    },
    freshKey: {
      label: "Crear una clave bancaria nueva",
      detail: "Genera un certificado nuevo y regístralo en Enable Banking cuando quieras sincronización automática.",
    },
    reply: "Si necesitas ayuda con Enable Banking, responde a este correo y cuéntanos dónde te quedaste.",
    footer: (brand) => `Recibes este correo porque una clave bancaria pendiente de tu cuenta de ${brand} caducó antes de añadir transacciones.`,
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    subject: "La tua chiave bancaria in attesa è scaduta",
    withImport: {
      preheader: "Importa un estratto conto senza chiave, oppure generane una nuova quando vuoi.",
      heading: "La tua chiave bancaria in attesa è scaduta",
      intro: (brand) => `La chiave Enable Banking che hai creato su ${brand} è scaduta dopo 7 giorni senza attivazione. Puoi importare le tue transazioni senza chiave.`,
      cta: "Importa un estratto conto",
    },
    noImport: {
      preheader: "Genera una nuova chiave bancaria quando vuoi collegare la tua banca.",
      heading: "La tua chiave bancaria in attesa è scaduta",
      intro: (brand) => `La chiave Enable Banking che hai creato su ${brand} è scaduta dopo 7 giorni senza attivazione. Puoi generare un nuovo certificato quando vuoi collegare la tua banca.`,
      cta: "Crea una nuova chiave bancaria",
    },
    importStatement: {
      label: "Importa un estratto conto",
      detail: "Scarica un estratto conto in CSV dalla tua banca e caricalo sul tuo conto.",
    },
    freshKey: {
      label: "Crea una nuova chiave bancaria",
      detail: "Genera un nuovo certificato e registralo su Enable Banking quando vuoi attivare la sincronizzazione automatica.",
    },
    reply: "Se hai bisogno di aiuto con Enable Banking, rispondi a questa email e raccontaci dove hai avuto difficoltà.",
    footer: (brand) => `Ricevi questa email perché una chiave bancaria in attesa sul tuo account ${brand} è scaduta prima che venissero aggiunte transazioni.`,
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    subject: "Votre clé Enable Banking en attente a expiré",
    withImport: {
      preheader: "Importez un relevé bancaire sans clé, ou générez une nouvelle clé à tout moment.",
      heading: "Votre clé Enable Banking en attente a expiré",
      intro: (brand) => `La clé Enable Banking que vous avez créée dans ${brand} a expiré après 7 jours sans activation. Vous pouvez importer vos transactions sans clé.`,
      cta: "Importer un relevé",
    },
    noImport: {
      preheader: "Générez une nouvelle clé Enable Banking quand vous souhaitez connecter votre banque.",
      heading: "Votre clé Enable Banking en attente a expiré",
      intro: (brand) => `La clé Enable Banking que vous avez créée dans ${brand} a expiré après 7 jours sans activation. Vous pouvez générer un nouveau certificat quand vous souhaitez connecter votre banque.`,
      cta: "Créer une nouvelle clé Enable Banking",
    },
    importStatement: {
      label: "Importer un relevé bancaire",
      detail: "Téléchargez un relevé CSV depuis votre banque et importez-le dans votre compte.",
    },
    freshKey: {
      label: "Créer une nouvelle clé Enable Banking",
      detail: "Générez un nouveau certificat et enregistrez-le chez Enable Banking quand vous souhaitez activer la synchronisation automatique.",
    },
    reply: "Si vous avez besoin d’aide avec Enable Banking, répondez à cet e-mail pour nous dire ce qui vous a posé problème.",
    footer: (brand) => `Vous recevez cet e-mail car une clé Enable Banking en attente sur votre compte ${brand} a expiré avant l’ajout de transactions.`,
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    subject: "Ihr Enable-Banking-Schlüssel ist abgelaufen",
    withImport: {
      preheader: "Importieren Sie einen Kontoauszug ohne Schlüssel oder erstellen Sie jederzeit einen neuen.",
      heading: "Ihr Enable-Banking-Schlüssel ist abgelaufen",
      intro: (brand) => `Der Enable-Banking-Schlüssel, den Sie in ${brand} erstellt haben, ist nach 7 Tagen ohne Aktivierung abgelaufen. Ihre Transaktionen können Sie auch ohne Schlüssel importieren.`,
      cta: "Kontoauszug importieren",
    },
    noImport: {
      preheader: "Erstellen Sie ein neues Zertifikat, sobald Sie Ihre Bank verbinden möchten.",
      heading: "Ihr Enable-Banking-Schlüssel ist abgelaufen",
      intro: (brand) => `Der Enable-Banking-Schlüssel, den Sie in ${brand} erstellt haben, ist nach 7 Tagen ohne Aktivierung abgelaufen. Sie können jederzeit ein neues Zertifikat erstellen, um Ihre Bank zu verbinden.`,
      cta: "Neuen Schlüssel erstellen",
    },
    importStatement: {
      label: "Kontoauszug importieren",
      detail: "Laden Sie bei Ihrer Bank einen Kontoauszug als CSV-Datei herunter und importieren Sie ihn in Ihr Konto.",
    },
    freshKey: {
      label: "Neuen Enable-Banking-Schlüssel erstellen",
      detail: "Erstellen Sie ein neues Zertifikat und registrieren Sie es bei Enable Banking, wenn Ihre Bank automatisch synchronisiert werden soll.",
    },
    reply: "Wenn Sie Hilfe mit Enable Banking brauchen, antworten Sie auf diese E-Mail und schreiben Sie uns, wo es hakt.",
    footer: (brand) => `Sie erhalten diese E-Mail, weil ein Enable-Banking-Schlüssel in Ihrem ${brand}-Konto abgelaufen ist, bevor Transaktionen hinzugefügt wurden.`,
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

const leadCopy = ({ importUrl, language }: Pick<BankKeyLapseRescueEmailProps, "importUrl" | "language">): LeadCopy =>
  importUrl ? COPY[language].withImport : COPY[language].noImport;

export const getBankKeyLapseRescueSubject = (props: Pick<BankKeyLapseRescueEmailProps, "language">) => COPY[props.language].subject;
export const getBankKeyLapseRescuePreheader = (props: Pick<BankKeyLapseRescueEmailProps, "importUrl" | "language">) => leadCopy(props).preheader;

/**
 * Sent once (at most every 90 days) when a person's pending Enable Banking key lapses at Day 7 and
 * the household still has no transactions or trades. Leads with importing a bank statement when
 * file storage is configured, with starting a fresh bank key as the secondary option.
 */
export default function BankKeyLapseRescueEmail(props: BankKeyLapseRescueEmailProps) {
  const t = COPY[props.language];
  const lead = leadCopy(props);
  const brand = resolveBrandName(props.brandName);
  const steps = props.importUrl
    ? [
        { detail: t.importStatement.detail, href: campaignUrl(props.importUrl, "bank_key_lapse_rescue"), label: t.importStatement.label },
        { detail: t.freshKey.detail, href: campaignUrl(props.freshKeyUrl, "bank_key_lapse_rescue"), label: t.freshKey.label },
      ]
    : undefined;
  const body = [lead.intro(brand), ...(props.replyEnabled ? [t.reply] : [])];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={lead.preheader}
      firstName={props.firstName}
      heading={lead.heading}
      body={body}
      steps={steps}
      ctaLabel={lead.cta}
      ctaUrl={campaignUrl(props.importUrl ?? props.freshKeyUrl, "bank_key_lapse_rescue")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
