import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { DataExportReadyEmailProps, TransactionalEmailLanguage } from "../types";

export type { DataExportReadyEmailProps } from "../types";

interface LanguageCopy {
  body: [(brand: string) => string, string, string];
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Your ${brand} data export is ready`,
    heading: "Your data export is ready",
    body: [
      (brand) => `The export of your ${brand} data you asked for is ready.`,
      "Download it from Settings > Privacy within 24 hours. After that the file is deleted and you can start a new export.",
      "If you did not ask for this export, change your password and check the devices signed in to your account.",
    ],
    cta: "Download your data",
    footer: (brand) => `You're receiving this because you asked for an export of your ${brand} data.`,
  },
  pt: {
    subject: (brand) => `A exportação dos teus dados do ${brand} está pronta`,
    heading: "A exportação dos teus dados está pronta",
    body: [
      (brand) => `A exportação dos teus dados do ${brand} que pediste está pronta.`,
      "Descarrega-a em Definições > Privacidade nas próximas 24 horas. Depois disso o ficheiro é apagado e podes pedir uma nova exportação.",
      "Se não pediste esta exportação, muda a tua palavra-passe e verifica os dispositivos com sessão iniciada na tua conta.",
    ],
    cta: "Descarregar os teus dados",
    footer: (brand) => `Recebes este email porque pediste uma exportação dos teus dados do ${brand}.`,
  },
  es: {
    subject: (brand) => `La exportación de tus datos de ${brand} está lista`,
    heading: "La exportación de tus datos está lista",
    body: [
      (brand) => `La exportación de tus datos de ${brand} que pediste está lista.`,
      "Descárgala en Configuración > Privacidad en las próximas 24 horas. Después, el archivo se elimina y puedes pedir una nueva exportación.",
      "Si no pediste esta exportación, cambia tu contraseña y revisa los dispositivos con sesión iniciada en tu cuenta.",
    ],
    cta: "Descargar tus datos",
    footer: (brand) => `Recibes este correo porque pediste una exportación de tus datos de ${brand}.`,
  },
  it: {
    subject: (brand) => `L'esportazione dei tuoi dati di ${brand} è pronta`,
    heading: "L'esportazione dei tuoi dati è pronta",
    body: [
      (brand) => `L'esportazione dei tuoi dati di ${brand} che hai richiesto è pronta.`,
      "Scaricala da Impostazioni > Privacy entro 24 ore. Dopo, il file viene eliminato e puoi avviare una nuova esportazione.",
      "Se non hai richiesto tu questa esportazione, cambia la password e controlla i dispositivi collegati al tuo account.",
    ],
    cta: "Scarica i tuoi dati",
    footer: (brand) => `Ricevi questa email perché hai richiesto un'esportazione dei tuoi dati di ${brand}.`,
  },
  fr: {
    subject: (brand) => `Votre export de données ${brand} est prêt`,
    heading: "Votre export de données est prêt",
    body: [
      (brand) => `L’export de vos données ${brand} que vous avez demandé est prêt.`,
      "Téléchargez-le dans Réglages > Confidentialité sous 24 heures. Passé ce délai, le fichier sera supprimé et vous pourrez lancer un nouvel export.",
      "Si vous n’avez pas demandé cet export, changez votre mot de passe et vérifiez les appareils connectés à votre compte.",
    ],
    cta: "Télécharger vos données",
    footer: (brand) => `Vous recevez cet e-mail car vous avez demandé un export de vos données ${brand}.`,
  },
  de: {
    subject: (brand) => `Ihr ${brand}-Datenexport ist bereit`,
    heading: "Ihr Datenexport ist bereit",
    body: [
      (brand) => `Der Export Ihrer ${brand}-Daten, den Sie angefordert haben, ist bereit.`,
      "Laden Sie ihn innerhalb von 24 Stunden unter Einstellungen → Datenschutz herunter. Danach wird die Datei gelöscht, und Sie können einen neuen Export starten.",
      "Falls Sie diesen Export nicht angefordert haben, ändern Sie Ihr Passwort und prüfen Sie, welche Geräte bei Ihrem Konto angemeldet sind.",
    ],
    cta: "Daten herunterladen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie einen Export Ihrer ${brand}-Daten angefordert haben.`,
  },
};

const paragraphs = (language: TransactionalEmailLanguage, brand: string) => {
  const [first, ...rest] = COPY[language].body;
  return [first(brand), ...rest];
};

export const getDataExportReadySubject = (props: Pick<DataExportReadyEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
/** The inbox preview is the first paragraph, as the email's own preview text. */
export const getDataExportReadyPreheader = (props: Pick<DataExportReadyEmailProps, "brandName" | "language">) =>
  paragraphs(props.language, resolveBrandName(props.brandName))[0] as string;

/**
 * The data export the person asked for is stored. Account mail: no unsubscribe. The email never
 * carries the file or a link to it: the button opens Settings > Privacy, which makes a fresh
 * download link.
 */
export default function DataExportReadyEmail(props: DataExportReadyEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const body = paragraphs(props.language, brand);

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={body[0] as string}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      ctaLabel={t.cta}
      ctaUrl={props.downloadUrl}
      footer={{ kind: "account", reason: t.footer(brand), settingsUrl: props.settingsUrl }}
      brandName={brand}
    />
  );
}
