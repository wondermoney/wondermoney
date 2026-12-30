import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { HouseholdMemberRemovedEmailProps, TransactionalEmailLanguage } from "../types";

export type { HouseholdMemberRemovedEmailProps } from "../types";

interface LanguageCopy {
  body: ((brand: string) => string)[];
  footer: (brand: string) => string;
  heading: string;
  preheader: string;
  signedOut: string;
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `You were removed from your ${brand} household`,
    preheader: "You no longer have access to this household.",
    heading: "You were removed from the household",
    signedOut: "You were signed out on all your devices.",
    body: [
      () => "The accounts and transactions you added stay with the household. Your bank connections there have been disconnected.",
      (brand) => `Your ${brand} account is still yours. If you sign in again, you'll have a household of your own.`,
    ],
    footer: (brand) => `You're receiving this because you were removed from a household on ${brand}.`,
  },
  pt: {
    subject: (brand) => `Foste removido do teu agregado no ${brand}`,
    preheader: "Deixaste de ter acesso a este agregado.",
    heading: "Foste removido do agregado",
    signedOut: "A tua sessão foi terminada em todos os teus dispositivos.",
    body: [
      () => "As contas e as transações que adicionaste ficam no agregado. As tuas ligações bancárias nesse agregado foram desligadas.",
      (brand) => `A tua conta do ${brand} continua a ser tua. Se voltares a iniciar sessão, terás um agregado só teu.`,
    ],
    footer: (brand) => `Recebes este email porque foste removido de um agregado no ${brand}.`,
  },
  es: {
    subject: (brand) => `Te han quitado de tu hogar en ${brand}`,
    preheader: "Ya no tienes acceso a este hogar.",
    heading: "Te han quitado del hogar",
    signedOut: "Se ha cerrado tu sesión en todos tus dispositivos.",
    body: [
      () => "Las cuentas y las transacciones que añadiste se quedan en el hogar. Tus conexiones bancarias en ese hogar se han desconectado.",
      (brand) => `Tu cuenta de ${brand} sigue siendo tuya. Si vuelves a iniciar sesión, tendrás tu propio hogar.`,
    ],
    footer: (brand) => `Recibes este correo porque te han quitado de un hogar en ${brand}.`,
  },
  it: {
    subject: (brand) => `Non fai più parte della famiglia su ${brand}`,
    preheader: "Non hai più accesso a questa famiglia.",
    heading: "Non fai più parte della famiglia",
    signedOut: "Le tue sessioni sono state chiuse su tutti i tuoi dispositivi.",
    body: [
      () => "I conti e le transazioni che hai aggiunto restano alla famiglia. I tuoi collegamenti bancari in questa famiglia sono stati disattivati.",
      (brand) => `Il tuo account ${brand} resta tuo. Se accedi di nuovo, avrai una famiglia tutta tua.`,
    ],
    footer: (brand) => `Ricevi questa email perché il tuo account è stato rimosso da una famiglia su ${brand}.`,
  },
  fr: {
    subject: (brand) => `Vous ne faites plus partie du foyer sur ${brand}`,
    preheader: "Vous n’avez plus accès à ce foyer.",
    heading: "Vous ne faites plus partie du foyer",
    signedOut: "Vos sessions ont été fermées sur tous vos appareils.",
    body: [
      () => "Les comptes et les transactions que vous avez ajoutés restent dans le foyer. Vos connexions bancaires dans ce foyer ont été désactivées.",
      (brand) => `Votre compte ${brand} reste le vôtre. Si vous vous reconnectez, vous disposerez de votre propre foyer.`,
    ],
    footer: (brand) => `Vous recevez cet e-mail car votre accès à un foyer ${brand} a été retiré.`,
  },
  de: {
    subject: (brand) => `Sie wurden aus Ihrem ${brand}-Haushalt entfernt`,
    preheader: "Sie haben keinen Zugriff mehr auf diesen Haushalt.",
    heading: "Sie wurden aus dem Haushalt entfernt",
    signedOut: "Sie wurden auf allen Ihren Geräten abgemeldet.",
    body: [
      () => "Die Konten und Transaktionen, die Sie hinzugefügt haben, bleiben im Haushalt. Ihre Bankanbindungen dort wurden getrennt.",
      (brand) => `Ihr ${brand}-Konto gehört weiterhin Ihnen. Wenn Sie sich wieder anmelden, haben Sie einen eigenen Haushalt.`,
    ],
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie aus einem Haushalt in ${brand} entfernt wurden.`,
  },
};

export const getHouseholdMemberRemovedSubject = (props: Pick<HouseholdMemberRemovedEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getHouseholdMemberRemovedPreheader = (props: Pick<HouseholdMemberRemovedEmailProps, "language">) =>
  COPY[props.language].preheader;

/**
 * Sent once to a member who was removed from a household by an owner or admin (never when leaving
 * voluntarily). Account mail: no unsubscribe, no CTA, no links, plain and factual.
 */
export default function HouseholdMemberRemovedEmail(props: HouseholdMemberRemovedEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const intro = props.signedOut ? `${t.preheader} ${t.signedOut}` : t.preheader;
  const body = [intro, ...t.body.map((paragraph) => paragraph(brand))];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      body={body}
      footer={{ kind: "account", reason: t.footer(brand) }}
      brandName={brand}
    />
  );
}
