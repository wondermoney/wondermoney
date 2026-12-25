import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { BankRecoveryEmailProps, TransactionalEmailLanguage } from "../types";

export type { BankRecoveryEmailProps } from "../types";

interface LanguageCopy {
  body: [(brand: string) => string, (brand: string) => string];
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  reply: string;
  step1DetailFallback: string;
  step1DetailWithBank: (bank: string) => string;
  step1Label: string;
  step2Detail: string;
  step2Label: string;
  subject: string;
  unsubscribe: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    body: [
      (brand) => `Your bank connection didn't finish, so your accounts may be out of date in ${brand}.`,
      (brand) => `Reopen ${brand} and retry the connection from the app. It only takes a moment.`,
    ],
    cta: "Retry the connection",
    heading: "Let's finish connecting your bank",
    step1DetailFallback: "The last attempt didn't reach linked status",
    step1DetailWithBank: (bank) => `Attempt with ${bank}`,
    step1Label: "Attempt interrupted",
    step2Detail: "Confirm the authorization with your bank again",
    step2Label: "Resume the connection",
    subject: "Your bank connection needs another try",
    unsubscribe: "Unsubscribe from account recovery emails",
    reply: "If it still doesn't work, just reply and we'll help.",
    footer: (brand) => `You're receiving this because a bank connection you started in ${brand} didn't finish.`,
  },
  pt: {
    body: [
      (brand) => `A tua ligação bancária não ficou concluída, por isso as tuas contas podem não estar atualizadas na ${brand}.`,
      (brand) => `Volta a abrir a ${brand} e tenta novamente a ligação a partir da aplicação. Demora só um momento.`,
    ],
    cta: "Tentar novamente",
    heading: "Vamos concluir a ligação ao teu banco",
    step1DetailFallback: "A última tentativa não chegou ao estado ligado",
    step1DetailWithBank: (bank) => `Tentativa com ${bank}`,
    step1Label: "Tentativa interrompida",
    step2Detail: "Volta a confirmar a autorização junto do banco",
    step2Label: "Retomar a ligação",
    subject: "A tua ligação bancária precisa de nova tentativa",
    unsubscribe: "Deixar de receber emails de recuperação de conta",
    reply: "Se continuar a falhar, responde a este email e ajudamos.",
    footer: (brand) => `Recebes este email porque uma ligação bancária que começaste na ${brand} não ficou concluída.`,
  },
  es: {
    body: [
      (brand) => `Tu conexión bancaria no llegó a completarse, así que es posible que tus cuentas no estén al día en ${brand}.`,
      (brand) => `Vuelve a abrir ${brand} e intenta de nuevo la conexión desde la aplicación. Solo lleva un momento.`,
    ],
    cta: "Reintentar la conexión",
    heading: "Terminemos de conectar tu banco",
    step1DetailFallback: "El último intento no llegó a quedar conectado",
    step1DetailWithBank: (bank) => `Intento con ${bank}`,
    step1Label: "Intento interrumpido",
    step2Detail: "Vuelve a confirmar la autorización con tu banco",
    step2Label: "Retomar la conexión",
    subject: "Tu conexión bancaria necesita otro intento",
    unsubscribe: "Dejar de recibir correos de recuperación de cuenta",
    reply: "Si sigue sin funcionar, responde a este correo y te ayudamos.",
    footer: (brand) => `Recibes este correo porque una conexión bancaria que empezaste en ${brand} no llegó a completarse.`,
  },
  it: {
    body: [
      (brand) => `La connessione con la tua banca non è stata completata, quindi i tuoi conti in ${brand} potrebbero non essere aggiornati.`,
      (brand) => `Riapri ${brand} e riprova la connessione dall'app. Ci vuole solo un attimo.`,
    ],
    cta: "Riprova la connessione",
    heading: "Completiamo la connessione con la tua banca",
    step1DetailFallback: "L'ultimo tentativo non è arrivato al collegamento",
    step1DetailWithBank: (bank) => `Tentativo con ${bank}`,
    step1Label: "Tentativo interrotto",
    step2Detail: "Conferma di nuovo l'autorizzazione con la tua banca",
    step2Label: "Riprendi la connessione",
    subject: "La tua connessione bancaria ha bisogno di un nuovo tentativo",
    unsubscribe: "Annulla l'iscrizione alle email per il ripristino dei conti",
    reply: "Se ancora non funziona, rispondi a questa email e ti aiutiamo.",
    footer: (brand) => `Ricevi questa email perché una connessione bancaria che hai avviato su ${brand} non è stata completata.`,
  },
};

/** The second paragraph asks for a reply only when replies reach someone (`replyEnabled`). */
const paragraphs = (language: TransactionalEmailLanguage, brand: string, replyEnabled = false) => {
  const t = COPY[language];
  const [first, second] = t.body;
  return [first(brand), replyEnabled ? `${second(brand)} ${t.reply}` : second(brand)];
};

export const getBankRecoverySubject = (props: Pick<BankRecoveryEmailProps, "language">) => COPY[props.language].subject;
/** The inbox preview is the first paragraph, as the email's own preview text. */
export const getBankRecoveryPreheader = (props: Pick<BankRecoveryEmailProps, "brandName" | "language">) =>
  paragraphs(props.language, resolveBrandName(props.brandName))[0] as string;

/**
 * A bank connection the person started did not finish; the button reopens it. Notification mail
 * (account recovery emails): its unsubscribe turns off that kind only.
 */
export default function BankRecoveryEmail(props: BankRecoveryEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const body = paragraphs(props.language, brand, props.replyEnabled);
  const bankName = props.bankName?.trim();

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={body[0] as string}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      steps={[
        { detail: bankName ? t.step1DetailWithBank(bankName) : t.step1DetailFallback, label: t.step1Label },
        { detail: t.step2Detail, label: t.step2Label },
      ]}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.recoveryUrl, "bank_recovery")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    />
  );
}
