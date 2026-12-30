import { campaignUrl } from "../campaign-url";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";
import { COPY as quietCopy, type QuietEmailProps } from "./quiet";

/** The same generic invitation goes to every address. No name, account or activity details. */
export type QuietCheckInEmailProps = Pick<QuietEmailProps, "brandName" | "ctaUrl" | "language" | "settingsUrl" | "unsubscribeUrl">;

export const COPY = {
  en: {
    subject: "A quick 2-minute check-in on your month",
    preheader: "Home shows your month so far.",
    heading: "How’s your month going?",
    body: "Take a look at your month on Home. If a transaction is missing, select the account to add it.",
    cta: "Open Home",
    footer: "You’re receiving this email because tips to get started are on.",
  },
  pt: {
    subject: "Dois minutos para reveres o teu mês",
    preheader: "Vê o resumo do mês no Início.",
    heading: "Como vai o teu mês?",
    body: "No Início, vê como está a correr o mês. Se faltar alguma transação, podes selecionar a conta e adicioná-la.",
    cta: "Ir para o Início",
    footer: "Recebes este email porque tens as dicas para começar ativadas.",
  },
  es: {
    subject: "Dos minutos para repasar tu mes",
    preheader: "En Inicio tienes el resumen del mes.",
    heading: "¿Cómo va tu mes?",
    body: "Echa un vistazo al mes en Inicio. Si falta alguna transacción, puedes abrir la cuenta y añadirla.",
    cta: "Ir a Inicio",
    footer: "Recibes este correo porque tienes activados los consejos para empezar.",
  },
  it: {
    subject: "Due minuti per fare il punto sul mese",
    preheader: "Nella Home trovi il riepilogo del mese.",
    heading: "Come sta andando il mese?",
    body: "Dai un’occhiata al riepilogo del mese nella Home. Se manca una transazione, puoi selezionare il conto e aggiungerla.",
    cta: "Vai alla Home",
    footer: "Ricevi questa email perché i consigli per iniziare sono attivi.",
  },
  fr: {
    subject: "Deux minutes pour faire le point sur le mois",
    preheader: "Retrouvez le résumé du mois sur la page d’accueil.",
    heading: "Comment se passe votre mois ?",
    body: "Consultez le résumé du mois sur la page d’accueil. S’il manque une transaction, vous pouvez sélectionner le compte et l’ajouter.",
    cta: "Aller à l’accueil",
    footer: "Vous recevez cet e-mail car les conseils de prise en main sont activés.",
  },
  de: {
    subject: "Ein kurzer Blick auf Ihren Monat",
    preheader: "Die Startseite zeigt Ihren Monat bis heute.",
    heading: "Wie läuft Ihr Monat?",
    body: "Sehen Sie sich Ihren Monat auf der Startseite an. Falls eine Transaktion fehlt, wählen Sie das Konto aus, um sie hinzuzufügen.",
    cta: "Startseite öffnen",
    footer: "Sie erhalten diese E-Mail, weil die Tipps für den Einstieg eingeschaltet sind.",
  },
} satisfies Record<TransactionalEmailLanguage, Record<string, string>>;

export default function QuietCheckInEmail({ brandName, ctaUrl, language, settingsUrl, unsubscribeUrl }: QuietCheckInEmailProps) {
  const t = COPY[language];
  const quiet = quietCopy[language];
  return (
    <LifecycleNudgeLayout
      brandName={brandName}
      language={language}
      preview={t.preheader}
      heading={t.heading}
      body={[t.body, quiet.seldom]}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(ctaUrl, "quiet_check_in")}
      footer={{ kind: "notification", reason: t.footer, settingsUrl, unsubscribeLabel: quiet.unsubscribe, unsubscribeUrl }}
    />
  );
}
