import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { HouseholdMemberRemovedEmailProps, TransactionalEmailLanguage } from "../types";

export type { HouseholdMemberRemovedEmailProps } from "../types";

interface LanguageCopy {
  body: ((brand: string) => string)[];
  footer: (brand: string) => string;
  heading: string;
  preheader: string;
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `You were removed from your ${brand} household`,
    preheader: "You no longer have access to this household and have been signed out.",
    heading: "You were removed from the household",
    body: [
      (brand) => `You were removed from the household on ${brand} and signed out on all your devices.`,
      () => "You no longer have access to its shared accounts, budgets and goals, and any bank connections you linked there have been disconnected. The accounts and transactions you added stay with the household.",
      (brand) => `Your ${brand} account is still yours. If you sign in again, you'll have a household of your own.`,
    ],
    footer: (brand) => `You're receiving this because you were removed from a household on ${brand}.`,
  },
  pt: {
    subject: (brand) => `Foste removido do teu agregado no ${brand}`,
    preheader: "Deixaste de ter acesso a este agregado e a tua sessão foi terminada.",
    heading: "Foste removido do agregado",
    body: [
      (brand) => `Foste removido do agregado no ${brand} e a tua sessão foi terminada em todos os teus dispositivos.`,
      () => "Deixaste de ter acesso às contas, orçamentos e objetivos partilhados, e as ligações bancárias que lá tinhas foram desligadas. As contas e as transações que adicionaste ficam no agregado.",
      (brand) => `A tua conta do ${brand} continua a ser tua. Se voltares a iniciar sessão, terás um agregado só teu.`,
    ],
    footer: (brand) => `Recebes este email porque foste removido de um agregado no ${brand}.`,
  },
  es: {
    subject: (brand) => `Te han quitado de tu hogar en ${brand}`,
    preheader: "Ya no tienes acceso a este hogar y se ha cerrado tu sesión.",
    heading: "Te han quitado del hogar",
    body: [
      (brand) => `Te han quitado del hogar en ${brand} y se ha cerrado tu sesión en todos tus dispositivos.`,
      () => "Ya no tienes acceso a las cuentas, presupuestos y objetivos compartidos, y las conexiones bancarias que habías vinculado allí se han desconectado. Las cuentas y las transacciones que añadiste se quedan en el hogar.",
      (brand) => `Tu cuenta de ${brand} sigue siendo tuya. Si vuelves a iniciar sesión, tendrás tu propio hogar.`,
    ],
    footer: (brand) => `Recibes este correo porque te han quitado de un hogar en ${brand}.`,
  },
  it: {
    subject: (brand) => `Non fai più parte della famiglia su ${brand}`,
    preheader: "Non hai più accesso a questa famiglia e le tue sessioni sono state chiuse.",
    heading: "Non fai più parte della famiglia",
    body: [
      (brand) => `Il tuo account è stato rimosso dalla famiglia su ${brand} e tutte le tue sessioni sono state chiuse.`,
      () => "Non hai più accesso ai conti, ai budget e agli obiettivi condivisi, e le connessioni bancarie che avevi collegato lì sono state scollegate. I conti e le transazioni che hai aggiunto restano alla famiglia.",
      (brand) => `Il tuo account ${brand} resta tuo. Se accedi di nuovo, avrai una famiglia tutta tua.`,
    ],
    footer: (brand) => `Ricevi questa email perché il tuo account è stato rimosso da una famiglia su ${brand}.`,
  },
  fr: {
    subject: (brand) => `Vous ne faites plus partie du foyer sur ${brand}`,
    preheader: "Vous n’avez plus accès à ce foyer et toutes vos sessions ont été fermées.",
    heading: "Vous ne faites plus partie du foyer",
    body: [
      (brand) => `Votre accès au foyer sur ${brand} a été retiré et toutes vos sessions ont été fermées sur vos appareils.`,
      () => "Vous n’avez plus accès aux comptes, budgets et objectifs partagés, et les connexions bancaires que vous y aviez liées ont été déconnectées. Les comptes et les transactions que vous avez ajoutés restent dans le foyer.",
      (brand) => `Votre compte ${brand} reste le vôtre. Si vous vous reconnectez, vous disposerez de votre propre foyer.`,
    ],
    footer: (brand) => `Vous recevez cet e-mail car votre accès à un foyer ${brand} a été retiré.`,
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
  const body = t.body.map((paragraph) => paragraph(brand));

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
