import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { resolveBrandName } from "../components/Brand";
import { LinkFallback } from "../components/LinkFallback";
import type { EmailVerificationEmailProps, TransactionalEmailLanguage } from "../types";

export type { EmailVerificationEmailProps } from "../types";

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  ignoreNote: (brand: string) => string;
  intro: (brand: string) => string;
  linkNote: string;
  preheader: string;
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Verify your ${brand} email`,
    preheader: "Confirm your email address to finish setting up your account.",
    heading: "Confirm your email address",
    intro: (brand) => `Welcome to ${brand}! Confirm your email address with the button below.`,
    cta: "Confirm email address",
    linkNote: "If the button doesn't work, copy this link into your browser:",
    ignoreNote: (brand) => `If you didn't create a ${brand} account, you can ignore this email.`,
    footer: (brand) => `You're receiving this because this address was used for a ${brand} account.`,
  },
  pt: {
    subject: (brand) => `Confirma o teu email no ${brand}`,
    preheader: "Confirma o teu endereço de email para concluíres a configuração da conta.",
    heading: "Confirma o teu endereço de email",
    intro: (brand) => `Bem-vindo ao ${brand}! Confirma o teu endereço de email com o botão abaixo.`,
    cta: "Confirmar endereço de email",
    linkNote: "Se o botão não funcionar, copia este link para o teu navegador:",
    ignoreNote: (brand) => `Se não criaste uma conta no ${brand}, podes ignorar este email.`,
    footer: (brand) => `Recebes este email porque este endereço foi usado numa conta ${brand}.`,
  },
  es: {
    subject: (brand) => `Verifica tu correo de ${brand}`,
    preheader: "Confirma tu dirección de correo para terminar de configurar tu cuenta.",
    heading: "Confirma tu dirección de correo",
    intro: (brand) => `¡Te damos la bienvenida a ${brand}! Confirma tu dirección de correo con el botón de abajo.`,
    cta: "Confirmar dirección de correo",
    linkNote: "Si el botón no funciona, copia este enlace en tu navegador:",
    ignoreNote: (brand) => `Si no creaste una cuenta en ${brand}, puedes ignorar este correo.`,
    footer: (brand) => `Recibes este correo porque esta dirección se usó en una cuenta de ${brand}.`,
  },
  it: {
    subject: (brand) => `Verifica la tua email su ${brand}`,
    preheader: "Conferma il tuo indirizzo email per completare la configurazione del tuo account.",
    heading: "Conferma il tuo indirizzo email",
    intro: (brand) => `Ti diamo il benvenuto su ${brand}! Conferma il tuo indirizzo email con il pulsante qui sotto.`,
    cta: "Conferma l'indirizzo email",
    linkNote: "Se il pulsante non funziona, copia questo link nel tuo browser:",
    ignoreNote: (brand) => `Se non hai creato un account su ${brand}, puoi ignorare questa email.`,
    footer: (brand) => `Ricevi questa email perché questo indirizzo è stato usato per un account ${brand}.`,
  },
  fr: {
    subject: (brand) => `Confirmez votre adresse e-mail pour ${brand}`,
    preheader: "Confirmez votre adresse e-mail pour terminer la création de votre compte.",
    heading: "Confirmez votre adresse e-mail",
    intro: (brand) => `Bienvenue sur ${brand} ! Confirmez votre adresse e-mail avec le bouton ci-dessous.`,
    cta: "Confirmer l’adresse e-mail",
    linkNote: "Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :",
    ignoreNote: (brand) => `Si vous n’avez pas créé de compte ${brand}, ignorez cet e-mail.`,
    footer: (brand) => `Vous recevez cet e-mail car cette adresse a été utilisée pour un compte ${brand}.`,
  },
  de: {
    subject: (brand) => `Bestätigen Sie Ihre E-Mail-Adresse für ${brand}`,
    preheader: "Bestätigen Sie Ihre E-Mail-Adresse, um die Registrierung abzuschließen.",
    heading: "E-Mail-Adresse bestätigen",
    intro: (brand) => `Willkommen bei ${brand}! Bestätigen Sie Ihre E-Mail-Adresse mit der Schaltfläche unten.`,
    cta: "E-Mail-Adresse bestätigen",
    linkNote: "Falls die Schaltfläche nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:",
    ignoreNote: (brand) => `Falls Sie sich nicht bei ${brand} registriert haben, können Sie diese E-Mail ignorieren.`,
    footer: (brand) => `Sie erhalten diese E-Mail, weil diese Adresse für ein ${brand}-Konto verwendet wurde.`,
  },
};

export const getEmailVerificationSubject = (props: EmailVerificationEmailProps) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getEmailVerificationPreheader = (props: EmailVerificationEmailProps) => COPY[props.language].preheader;

/** The email-verification link better-auth issues. Transactional: no unsubscribe, no tracking. */
export default function EmailVerificationEmail(props: EmailVerificationEmailProps) {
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
      ctaUrl={props.verificationUrl}
      footer={{ kind: "account", reason: t.footer(brand) }}
      brandName={brand}
    >
      <LinkFallback label={t.linkNote} url={props.verificationUrl} notes={[t.ignoreNote(brand)]} />
    </TransactionalEmailLayout>
  );
}
