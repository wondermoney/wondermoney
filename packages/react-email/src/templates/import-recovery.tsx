import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";

export interface ImportRecoveryEmailProps {
  brandName?: string;
  language: TransactionalEmailLanguage;
  recoveryUrl: string;
  settingsUrl: string;
  unsubscribeUrl: string;
}

export const COPY = {
  en: {
    subject: "How to import a CSV",
    preview: "Keep the column headings in the first row.",
    body: "Export a CSV from your bank or broker with the column headings in the first row. If a review is available on Home, choose Resume import to continue.",
    cta: "Open Home",
    footer: "This address is subscribed to account recovery emails. You can unsubscribe below.",
    unsubscribe: "Unsubscribe from account recovery emails",
  },
  pt: {
    subject: "Como importar um CSV",
    preview: "Mantém os títulos das colunas na primeira linha.",
    body: "Exporta um CSV do teu banco ou da tua corretora com os títulos das colunas na primeira linha. Se houver uma revisão disponível no Início, escolhe Retomar importação para continuar.",
    cta: "Abrir o Início",
    footer: "Este endereço está inscrito para receber emails de recuperação de conta. Podes deixar de os receber na ligação abaixo.",
    unsubscribe: "Deixar de receber emails de recuperação de conta",
  },
  es: {
    subject: "Cómo importar un CSV",
    preview: "Conserva los encabezados de las columnas en la primera fila.",
    body: "Exporta un CSV de tu banco o bróker con los encabezados de las columnas en la primera fila. Si hay una revisión disponible en Inicio, elige Retomar importación para continuar.",
    cta: "Abrir Inicio",
    footer: "Esta dirección está suscrita a los correos de recuperación de cuenta. Puedes darte de baja con el enlace de abajo.",
    unsubscribe: "Dejar de recibir correos de recuperación de cuenta",
  },
  it: {
    subject: "Come importare un CSV",
    preview: "Mantieni le intestazioni delle colonne nella prima riga.",
    body: "Esporta un CSV dalla tua banca o dal tuo broker con le intestazioni delle colonne nella prima riga. Se è disponibile una revisione nella Home, scegli Riprendi importazione per continuare.",
    cta: "Apri Home",
    footer: "Questo indirizzo è iscritto alle email per il ripristino dei conti. Puoi annullare l’iscrizione con il link qui sotto.",
    unsubscribe: "Annulla l’iscrizione alle email per il ripristino dei conti",
  },
  fr: {
    subject: "Comment importer un CSV",
    preview: "Gardez les en-têtes de colonnes sur la première ligne.",
    body: "Exportez un CSV depuis le site de votre banque ou de votre courtier en gardant les en-têtes de colonnes sur la première ligne. Si une vérification est disponible sur l’accueil, choisissez Reprendre l’importation pour continuer.",
    cta: "Ouvrir l’accueil",
    footer: "Cette adresse est abonnée aux e-mails de récupération de compte. Vous pouvez vous désabonner ci-dessous.",
    unsubscribe: "Se désabonner des e-mails de récupération de compte",
  },
  de: {
    subject: "So importieren Sie eine CSV-Datei",
    preview: "Die Spaltenüberschriften gehören in die erste Zeile.",
    body: "Exportieren Sie bei Ihrer Bank oder Ihrem Broker eine CSV-Datei mit den Spaltenüberschriften in der ersten Zeile. Falls auf der Startseite noch ein Import zu prüfen ist, wählen Sie dort „Import fortsetzen“.",
    cta: "Startseite öffnen",
    footer: "Sie erhalten diese E-Mail, weil „Hilfe bei Import und Synchronisierung“ für diese Adresse eingeschaltet ist. Unten können Sie das abbestellen.",
    unsubscribe: "Hilfe bei Import und Synchronisierung abbestellen",
  },
};

export const getImportRecoverySubject = ({ language }: ImportRecoveryEmailProps) => COPY[language].subject;
export const getImportRecoveryPreheader = ({ language }: ImportRecoveryEmailProps) => COPY[language].preview;

export default function ImportRecoveryEmail(props: ImportRecoveryEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  return (
    <LifecycleNudgeLayout
      brandName={brand}
      language={props.language}
      heading={t.subject}
      preview={t.preview}
      body={[t.body]}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.recoveryUrl, "import_recovery")}
      footer={{ kind: "notification", reason: t.footer, settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
    />
  );
}
