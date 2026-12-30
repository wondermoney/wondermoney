import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { resolveBrandName } from "../components/Brand";
import { LinkFallback } from "../components/LinkFallback";
import type { PasswordResetEmailProps, TransactionalEmailLanguage } from "../types";

export type { PasswordResetEmailProps } from "../types";

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  ignoreNote: string;
  intro: (brand: string) => string;
  linkNote: string;
  preheader: string;
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Reset your ${brand} password`,
    preheader: "Choose a new password with the link in this email.",
    heading: "Reset your password",
    intro: (brand) => `We received a request to reset the password of your ${brand} account. Use the button below to choose a new one.`,
    cta: "Choose a new password",
    linkNote: "If the button doesn't work, copy this link into your browser:",
    ignoreNote: "If you didn't ask for this, you can ignore this email. Your password stays as it is.",
    footer: (brand) => `You're receiving this because a password reset was requested for your ${brand} account.`,
  },
  pt: {
    subject: (brand) => `Repõe a tua palavra-passe do ${brand}`,
    preheader: "Escolhe uma nova palavra-passe com o link deste email.",
    heading: "Repõe a tua palavra-passe",
    intro: (brand) => `Recebemos um pedido para repor a palavra-passe da tua conta ${brand}. Usa o botão abaixo para escolheres uma nova.`,
    cta: "Escolher nova palavra-passe",
    linkNote: "Se o botão não funcionar, copia este link para o teu navegador:",
    ignoreNote: "Se não foste tu a pedir, podes ignorar este email. A tua palavra-passe fica como está.",
    footer: (brand) => `Recebes este email porque foi pedida a reposição da palavra-passe da tua conta ${brand}.`,
  },
  es: {
    subject: (brand) => `Restablece tu contraseña de ${brand}`,
    preheader: "Elige una contraseña nueva con el enlace de este correo.",
    heading: "Restablece tu contraseña",
    intro: (brand) => `Recibimos una solicitud para restablecer la contraseña de tu cuenta de ${brand}. Usa el botón de abajo para elegir una nueva.`,
    cta: "Elegir una contraseña nueva",
    linkNote: "Si el botón no funciona, copia este enlace en tu navegador:",
    ignoreNote: "Si no lo pediste, puedes ignorar este correo. Tu contraseña se queda como está.",
    footer: (brand) => `Recibes este correo porque se pidió restablecer la contraseña de tu cuenta de ${brand}.`,
  },
  it: {
    subject: (brand) => `Reimposta la tua password di ${brand}`,
    preheader: "Scegli una nuova password con il link in questa email.",
    heading: "Reimposta la tua password",
    intro: (brand) => `Abbiamo ricevuto una richiesta di reimpostazione della password del tuo account ${brand}. Usa il pulsante qui sotto per sceglierne una nuova.`,
    cta: "Scegli una nuova password",
    linkNote: "Se il pulsante non funziona, copia questo link nel tuo browser:",
    ignoreNote: "Se non l'hai richiesto tu, puoi ignorare questa email. La tua password resta invariata.",
    footer: (brand) => `Ricevi questa email perché è stata richiesta la reimpostazione della password del tuo account ${brand}.`,
  },
  fr: {
    subject: (brand) => `Réinitialisation de votre mot de passe ${brand}`,
    preheader: "Choisissez un nouveau mot de passe avec le lien de cet e-mail.",
    heading: "Réinitialisation de votre mot de passe",
    intro: (brand) => `Nous avons reçu une demande de réinitialisation du mot de passe de votre compte ${brand}. Choisissez-en un nouveau avec le bouton ci-dessous.`,
    cta: "Choisir un nouveau mot de passe",
    linkNote: "Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :",
    ignoreNote: "Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail. Votre mot de passe reste inchangé.",
    footer: (brand) => `Vous recevez cet e-mail car une réinitialisation du mot de passe a été demandée pour votre compte ${brand}.`,
  },
  de: {
    subject: (brand) => `Setzen Sie Ihr ${brand}-Passwort zurück`,
    preheader: "Wählen Sie mit dem Link in dieser E-Mail ein neues Passwort.",
    heading: "Passwort zurücksetzen",
    intro: (brand) => `Wir haben eine Anfrage erhalten, das Passwort Ihres ${brand}-Kontos zurückzusetzen. Wählen Sie mit der Schaltfläche unten ein neues.`,
    cta: "Neues Passwort wählen",
    linkNote: "Falls die Schaltfläche nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:",
    ignoreNote: "Falls Sie das nicht angefordert haben, können Sie diese E-Mail ignorieren. Ihr Passwort bleibt unverändert.",
    footer: (brand) => `Sie erhalten diese E-Mail, weil für Ihr ${brand}-Konto ein neues Passwort angefordert wurde.`,
  },
};

export const getPasswordResetSubject = (props: PasswordResetEmailProps) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getPasswordResetPreheader = (props: PasswordResetEmailProps) => COPY[props.language].preheader;

/** The password-reset link better-auth issues. Transactional: no unsubscribe, no tracking. */
export default function PasswordResetEmail(props: PasswordResetEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);

  return (
    <TransactionalEmailLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      intro={t.intro(brand)}
      ctaLabel={t.cta}
      ctaUrl={props.resetUrl}
      footer={{ kind: "account", reason: t.footer(brand) }}
      brandName={brand}
    >
      <LinkFallback label={t.linkNote} url={props.resetUrl} notes={[t.ignoreNote]} />
    </TransactionalEmailLayout>
  );
}
