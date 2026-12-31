import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { AccountSharedEmailProps, TransactionalEmailLanguage } from "../types";

export type { AccountSharedEmailProps } from "../types";

interface Facts {
  account: string;
  brand: string;
  member: string;
}

interface LanguageCopy {
  body: ((facts: Facts) => string)[];
  cta: string;
  footer: (brand: string) => string;
  heading: (facts: Facts) => string;
  subject: (facts: Facts) => string;
  /** Stands in for a member without a first name. */
  someMember: string;
  /** Stands in for an account without a name. */
  unnamedAccount: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: ({ member, account }) => `${member} now sees “${account}”`,
    heading: ({ member, account }) => `${member} now sees “${account}”`,
    body: [
      ({ member, account, brand }) => `${member} linked the same bank account to ${brand}. Instead of adding a second copy, they chose to use yours, so they can now view “${account}”, its balance and its transactions.`,
      () => "They can't change anything on it. You decide who sees this account: open its sharing settings to let them edit it too, or to hide it from them again.",
    ],
    cta: "Review who sees this account",
    someMember: "A household member",
    unnamedAccount: "one of your accounts",
    footer: (brand) => `You're receiving this because you own this account in your ${brand} household.`,
  },
  pt: {
    subject: ({ member, account }) => `${member} passou a ver “${account}”`,
    heading: ({ member, account }) => `${member} passou a ver “${account}”`,
    body: [
      ({ member, account, brand }) => `${member} ligou a mesma conta bancária ao ${brand}. Em vez de adicionar uma segunda cópia, escolheu usar a tua, por isso passou a ver “${account}”, o seu saldo e as suas transações.`,
      () => "Não pode alterar nada nela. Tu decides quem vê esta conta: abre as definições de partilha para também lhe deixares editá-la, ou para voltares a escondê-la.",
    ],
    cta: "Rever quem vê esta conta",
    someMember: "Um membro do agregado",
    unnamedAccount: "uma das tuas contas",
    footer: (brand) => `Recebes este email porque esta conta é tua no teu agregado do ${brand}.`,
  },
  es: {
    subject: ({ member, account }) => `${member} ahora ve «${account}»`,
    heading: ({ member, account }) => `${member} ahora ve «${account}»`,
    body: [
      ({ member, account, brand }) => `${member} vinculó la misma cuenta bancaria a ${brand}. En lugar de añadir una segunda copia, eligió usar la tuya, así que ahora puede ver «${account}», su saldo y sus transacciones.`,
      () => "No puede cambiar nada en ella. Tú decides quién ve esta cuenta: abre su configuración de uso compartido para dejar que también la edite, o para volver a ocultársela.",
    ],
    cta: "Revisar quién ve esta cuenta",
    someMember: "Un miembro del hogar",
    unnamedAccount: "una de tus cuentas",
    footer: (brand) => `Recibes este correo porque esta cuenta es tuya en tu hogar de ${brand}.`,
  },
  it: {
    subject: ({ member, account }) => `${member} ora vede «${account}»`,
    heading: ({ member, account }) => `${member} ora vede «${account}»`,
    body: [
      ({ member, account, brand }) => `${member} ha collegato lo stesso conto bancario a ${brand}. Invece di aggiungerne una seconda copia ha scelto di usare il tuo, quindi ora vede «${account}», il suo saldo e le sue transazioni.`,
      () => "Non può modificare nulla. Sei tu a decidere chi vede questo conto: apri le impostazioni di condivisione per permettergli anche di modificarlo, o per nasconderglielo di nuovo.",
    ],
    cta: "Controlla chi vede questo conto",
    someMember: "Un membro della famiglia",
    unnamedAccount: "uno dei tuoi conti",
    footer: (brand) => `Ricevi questa email perché questo conto è tuo nella tua famiglia su ${brand}.`,
  },
  fr: {
    subject: ({ member, account }) => `${member} peut maintenant voir « ${account} »`,
    heading: ({ member, account }) => `${member} peut maintenant voir « ${account} »`,
    body: [
      ({ member, account, brand }) => `${member} a connecté le même compte bancaire à ${brand}. Au lieu d’en ajouter une deuxième copie, cette personne a choisi d’utiliser le vôtre. Elle peut donc voir « ${account} », son solde et ses transactions.`,
      () => "Elle ne peut rien y modifier. C’est vous qui décidez qui voit ce compte : ouvrez ses réglages de partage pour permettre à cette personne de le modifier aussi, ou pour le lui masquer de nouveau.",
    ],
    cta: "Vérifier qui voit ce compte",
    someMember: "Un membre du foyer",
    unnamedAccount: "l’un de vos comptes",
    footer: (brand) => `Vous recevez cet e-mail car ce compte vous appartient dans votre foyer ${brand}.`,
  },
  de: {
    subject: ({ member, account }) => `${member} sieht jetzt „${account}“`,
    heading: ({ member, account }) => `${member} sieht jetzt „${account}“`,
    body: [
      ({ member, account, brand }) => `${member} hat dasselbe Bankkonto mit ${brand} verbunden und nutzt nun Ihr Konto, statt eine zweite Kopie anzulegen. Dieses Mitglied kann deshalb „${account}“, den Saldo und die Transaktionen ansehen.`,
      () => "Bearbeiten kann dieses Mitglied das Konto nicht. Sie bestimmen, wer dieses Konto sieht: Öffnen Sie die Freigabe des Kontos, um auch das Bearbeiten zu erlauben oder das Konto wieder zu verbergen.",
    ],
    cta: "Prüfen, wer dieses Konto sieht",
    someMember: "Ein Haushaltsmitglied",
    unnamedAccount: "eines Ihrer Konten",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Ihnen dieses Konto in Ihrem ${brand}-Haushalt gehört.`,
  },
};

const factsOf = (props: Pick<AccountSharedEmailProps, "accountName" | "brandName" | "language" | "memberName">): Facts => ({
  account: props.accountName?.trim() || COPY[props.language].unnamedAccount,
  brand: resolveBrandName(props.brandName),
  member: props.memberName?.trim() || COPY[props.language].someMember,
});

export const getAccountSharedSubject = (props: Pick<AccountSharedEmailProps, "accountName" | "brandName" | "language" | "memberName">) =>
  COPY[props.language].subject(factsOf(props));
/** The inbox preview is the first paragraph. */
export const getAccountSharedPreheader = (props: Pick<AccountSharedEmailProps, "accountName" | "brandName" | "language" | "memberName">) =>
  (COPY[props.language].body[0] as (facts: Facts) => string)(factsOf(props));

/**
 * Another member of the household now sees one of the person's private accounts: they linked the
 * same bank account and chose to use it rather than add a copy, which gave them view access. Account
 * mail: who sees a private account is not something to unsubscribe from. The button opens the
 * account's sharing settings.
 */
export default function AccountSharedEmail(props: AccountSharedEmailProps) {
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
      ctaUrl={props.sharingUrl}
      footer={{ kind: "account", reason: t.footer(facts.brand), settingsUrl: props.settingsUrl }}
      brandName={facts.brand}
    />
  );
}
