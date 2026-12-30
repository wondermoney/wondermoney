import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { HouseholdInviteAcceptedEmailProps, TransactionalEmailLanguage } from "../types";

export type { HouseholdInviteAcceptedEmailProps } from "../types";

interface Facts {
  brand: string;
  member: string;
}

interface LanguageCopy {
  body: ((facts: Facts) => string)[];
  cta: string;
  footer: (brand: string) => string;
  heading: (facts: Facts) => string;
  /** Stands in for an invitee without a display name or email. */
  someMember: string;
  subject: (facts: Facts) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: ({ member }) => `${member} joined your household`,
    heading: ({ member }) => `${member} joined your household`,
    body: [
      ({ member, brand }) => `${member} accepted your invitation and is now part of your ${brand} household.`,
      () => "They can already see shared accounts, budgets and goals. In Accounts, you can review who has access to each private account you own.",
    ],
    cta: "Choose accounts to share",
    someMember: "Someone you invited",
    footer: (brand) => `You're receiving this because you invited someone to your ${brand} household.`,
  },
  pt: {
    subject: ({ member }) => `${member} juntou-se ao teu agregado`,
    heading: ({ member }) => `${member} juntou-se ao teu agregado`,
    body: [
      ({ member, brand }) => `${member} aceitou o teu convite e já faz parte do teu agregado no ${brand}.`,
      () => "Já consegue ver as contas, os orçamentos e os objetivos partilhados. Em Contas, podes rever quem tem acesso a cada uma das tuas contas privadas.",
    ],
    cta: "Escolher contas a partilhar",
    someMember: "Alguém que convidaste",
    footer: (brand) => `Recebes este email porque convidaste alguém para o teu agregado no ${brand}.`,
  },
  es: {
    subject: ({ member }) => `${member} se unió a tu hogar`,
    heading: ({ member }) => `${member} se unió a tu hogar`,
    body: [
      ({ member, brand }) => `${member} aceptó tu invitación y ya forma parte de tu hogar en ${brand}.`,
      () => "Ya puede ver las cuentas, los presupuestos y los objetivos compartidos. En Cuentas, puedes revisar quién tiene acceso a cada una de tus cuentas privadas.",
    ],
    cta: "Elegir cuentas para compartir",
    someMember: "Alguien a quien invitaste",
    footer: (brand) => `Recibes este correo porque invitaste a alguien a tu hogar en ${brand}.`,
  },
  it: {
    subject: ({ member }) => `${member} ora fa parte della tua famiglia`,
    heading: ({ member }) => `${member} ora fa parte della tua famiglia`,
    body: [
      ({ member, brand }) => `${member} ha accettato il tuo invito e ora fa parte della tua famiglia su ${brand}.`,
      () => "Può già vedere i conti, i budget e gli obiettivi condivisi. In Conti puoi controllare chi ha accesso a ciascuno dei tuoi conti privati.",
    ],
    cta: "Scegli i conti da condividere",
    someMember: "Una persona che hai invitato",
    footer: (brand) => `Ricevi questa email perché hai invitato qualcuno nella tua famiglia su ${brand}.`,
  },
  fr: {
    subject: ({ member }) => `${member} a rejoint votre foyer`,
    heading: ({ member }) => `${member} a rejoint votre foyer`,
    body: [
      ({ member, brand }) => `${member} a accepté votre invitation et fait maintenant partie de votre foyer sur ${brand}.`,
      () => "Cette personne peut déjà voir les comptes, budgets et objectifs partagés. Dans Comptes, vous pouvez vérifier qui a accès à chacun de vos comptes privés.",
    ],
    cta: "Choisir les comptes à partager",
    someMember: "Une personne que vous avez invitée",
    footer: (brand) => `Vous recevez cet e-mail car vous avez invité quelqu’un à rejoindre votre foyer ${brand}.`,
  },
  de: {
    subject: ({ member }) => `${member} ist Ihrem Haushalt beigetreten`,
    heading: ({ member }) => `${member} ist Ihrem Haushalt beigetreten`,
    body: [
      ({ member, brand }) => `${member} hat Ihre Einladung angenommen und gehört jetzt zu Ihrem ${brand}-Haushalt.`,
      () => "Geteilte Konten, Budgets und Ziele sind für das neue Mitglied schon sichtbar. Unter „Konten“ können Sie prüfen, wer Zugriff auf Ihre privaten Konten hat.",
    ],
    cta: "Konten zum Teilen auswählen",
    someMember: "Eine von Ihnen eingeladene Person",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie jemanden in Ihren ${brand}-Haushalt eingeladen haben.`,
  },
};

const factsOf = (props: Pick<HouseholdInviteAcceptedEmailProps, "brandName" | "language" | "memberName">): Facts => ({
  brand: resolveBrandName(props.brandName),
  member: props.memberName?.replace(/\s+/gu, " ").trim() || COPY[props.language].someMember,
});

export const getHouseholdInviteAcceptedSubject = (props: Pick<HouseholdInviteAcceptedEmailProps, "brandName" | "language" | "memberName">) =>
  COPY[props.language].subject(factsOf(props));
/** The inbox preview is the first paragraph. */
export const getHouseholdInviteAcceptedPreheader = (props: Pick<HouseholdInviteAcceptedEmailProps, "brandName" | "language" | "memberName">) =>
  (COPY[props.language].body[0] as (facts: Facts) => string)(factsOf(props));

/**
 * Sent once to the inviter when their household invitation is accepted (either through a new
 * signup or an existing account confirming). Account mail: no unsubscribe, no campaign tracking.
 */
export default function HouseholdInviteAcceptedEmail(props: HouseholdInviteAcceptedEmailProps) {
  const t = COPY[props.language];
  const facts = factsOf(props);
  const body = t.body.map((paragraph) => paragraph(facts));

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={body[0] as string}
      firstName={props.firstName}
      heading={t.heading(facts)}
      body={body}
      ctaLabel={t.cta}
      ctaUrl={props.accountsUrl}
      footer={{ kind: "account", reason: t.footer(facts.brand), settingsUrl: props.settingsUrl }}
      brandName={facts.brand}
    />
  );
}
