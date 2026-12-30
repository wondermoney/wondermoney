import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { AccountDeletedEmailProps, TransactionalEmailLanguage } from "../types";

export type { AccountDeletedEmailProps } from "../types";

interface LanguageCopy {
  deleted: (brand: string) => string;
  footer: (brand: string) => string;
  goodbye: (brand: string) => string;
  heading: string;
  household: string;
  later: string;
  now: string;
  preheader: string;
  reply: string;
  subject: (brand: string) => string;
}

/**
 * What the deletion erases at once and what goes 30 days later, as the privacy policy's "Your
 * account" retention entry and the docs' Delete Account page state it. Change them together.
 */
export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Your ${brand} account has been deleted`,
    preheader: "As you asked. Here's what happens to your data.",
    heading: "Your account has been deleted",
    deleted: (brand) => `We've deleted your ${brand} account, as you asked. It can't be undone.`,
    now: "Straight away, we deleted your sign-in details (email address, password, passkeys and two-factor authentication), removed your name, email address and phone number from your profile, disconnected your banks and turned off your notifications.",
    household: "If you owned a household, it closed with your account and its other members no longer have access. If you were part of someone else's household, the accounts and transactions you added stay with it, with no name or email address attached.",
    later: "In 30 days we erase the rest for good: everything in a household that closed (its accounts, transactions, budgets, goals and portfolios, and the files attached to them) and your anonymised account record, unless a household you were part of keeps it beside the transactions you added.",
    reply: "Questions about your data? Reply to this email and we'll help.",
    goodbye: (brand) => `Thank you for using ${brand}. You're welcome back any time: just create a new account.`,
    footer: (brand) => `You're receiving this because your ${brand} account was deleted. It's the last email we'll send you.`,
  },
  pt: {
    subject: (brand) => `A tua conta do ${brand} foi eliminada`,
    preheader: "Como pediste. Vê o que acontece aos teus dados.",
    heading: "A tua conta foi eliminada",
    deleted: (brand) => `Eliminámos a tua conta do ${brand}, como pediste. Não é possível desfazer.`,
    now: "De imediato, apagámos os teus dados de início de sessão (email, palavra-passe, chaves de acesso e autenticação de dois fatores), retirámos o teu nome, email e número de telefone do perfil, desligámos os teus bancos e desativámos as tuas notificações.",
    household: "Se eras o titular de um agregado, ele foi fechado com a tua conta e os outros membros deixaram de ter acesso. Se fazias parte do agregado de outra pessoa, as contas e as transações que adicionaste ficam lá, sem nome nem email associados.",
    later: "Daqui a 30 dias apagamos o resto de vez: tudo o que estava num agregado fechado (as contas, as transações, os orçamentos, os objetivos e as carteiras, e os ficheiros anexados) e o registo anonimizado da tua conta, exceto se um agregado de que fazias parte o mantiver junto das transações que adicionaste.",
    reply: "Tens dúvidas sobre os teus dados? Responde a este email e ajudamos-te.",
    goodbye: (brand) => `Obrigado por teres usado o ${brand}. Podes voltar quando quiseres: basta criares uma nova conta.`,
    footer: (brand) => `Recebes este email porque a tua conta do ${brand} foi eliminada. É o último email que te enviamos.`,
  },
  es: {
    subject: (brand) => `Tu cuenta de ${brand} se ha eliminado`,
    preheader: "Como pediste. Esto es lo que pasa con tus datos.",
    heading: "Tu cuenta se ha eliminado",
    deleted: (brand) => `Hemos eliminado tu cuenta de ${brand}, como pediste. No se puede deshacer.`,
    now: "De inmediato, borramos tus datos de inicio de sesión (correo electrónico, contraseña, llaves de acceso y autenticación en dos pasos), quitamos tu nombre, correo y número de teléfono del perfil, desconectamos tus bancos y desactivamos tus notificaciones.",
    household: "Si eras el titular de un hogar, se cerró con tu cuenta y sus otros miembros ya no tienen acceso. Si formabas parte del hogar de otra persona, las cuentas y las transacciones que añadiste se quedan en él, sin nombre ni correo asociados.",
    later: "Dentro de 30 días borramos el resto para siempre: todo lo que había en un hogar cerrado (sus cuentas, transacciones, presupuestos, objetivos y carteras, y los archivos adjuntos) y el registro anonimizado de tu cuenta, salvo que un hogar del que formabas parte lo conserve junto a las transacciones que añadiste.",
    reply: "¿Tienes dudas sobre tus datos? Responde a este correo y te ayudamos.",
    goodbye: (brand) => `Gracias por usar ${brand}. Puedes volver cuando quieras: solo tienes que crear una cuenta nueva.`,
    footer: (brand) => `Recibes este correo porque tu cuenta de ${brand} se ha eliminado. Es el último correo que te enviamos.`,
  },
  it: {
    subject: (brand) => `Il tuo account ${brand} è stato eliminato`,
    preheader: "Come hai chiesto. Ecco cosa succede ai tuoi dati.",
    heading: "Il tuo account è stato eliminato",
    deleted: (brand) => `Abbiamo eliminato il tuo account ${brand}, come hai chiesto. Non si può annullare.`,
    now: "Subito abbiamo cancellato i tuoi dati di accesso (indirizzo email, password, passkey e autenticazione a due fattori), tolto dal profilo il tuo nome, l'indirizzo email e il numero di telefono, scollegato le tue banche e disattivato le tue notifiche.",
    household: "Se eri il proprietario di una famiglia, è stata chiusa con il tuo account e gli altri membri non vi hanno più accesso. Se facevi parte della famiglia di un'altra persona, i conti e le transazioni che hai aggiunto restano lì, senza nome né indirizzo email.",
    later: "Tra 30 giorni cancelliamo il resto per sempre: tutto ciò che c'era in una famiglia chiusa (conti, transazioni, budget, obiettivi e portafogli, con i file allegati) e il record anonimizzato del tuo account, a meno che una famiglia di cui facevi parte non lo conservi accanto alle transazioni che hai aggiunto.",
    reply: "Hai domande sui tuoi dati? Rispondi a questa email e ti aiutiamo.",
    goodbye: (brand) => `Grazie per aver usato ${brand}. Puoi tornare quando vuoi: basta creare un nuovo account.`,
    footer: (brand) => `Ricevi questa email perché il tuo account ${brand} è stato eliminato. È l'ultima email che ti inviamo.`,
  },
  fr: {
    subject: (brand) => `Votre compte ${brand} a été supprimé`,
    preheader: "Comme vous l’avez demandé. Voici ce que deviennent vos données.",
    heading: "Votre compte a été supprimé",
    deleted: (brand) => `Nous avons supprimé votre compte ${brand}, comme vous l’avez demandé. Cette action est définitive.`,
    now: "Nous avons aussitôt supprimé vos identifiants de connexion : adresse e-mail, mot de passe, clés d’accès (passkeys) et authentification à deux facteurs. Nous avons aussi retiré votre nom, votre adresse e-mail et votre numéro de téléphone de votre profil, déconnecté vos banques et désactivé vos notifications.",
    household: "Si vous étiez propriétaire d’un foyer, il a été fermé en même temps que votre compte et ses autres membres n’y ont plus accès. Si vous faisiez partie du foyer d’une autre personne, les comptes et les transactions que vous y avez ajoutés y restent, sans votre nom ni votre adresse e-mail.",
    later: "Dans 30 jours, nous effacerons définitivement le reste : tout le contenu d’un foyer fermé (ses comptes, transactions, budgets, objectifs et portefeuilles, et leurs pièces jointes) et la fiche anonymisée de votre compte, sauf si un foyer dont vous faisiez partie la conserve avec les transactions que vous y avez ajoutées.",
    reply: "Des questions sur vos données ? Répondez à cet e-mail et nous vous aiderons.",
    goodbye: (brand) => `Merci d’avoir utilisé ${brand}. Vous pouvez revenir quand vous voulez : il suffit de créer un nouveau compte.`,
    footer: (brand) => `Vous recevez cet e-mail car votre compte ${brand} a été supprimé. C’est le dernier que nous vous enverrons.`,
  },
  de: {
    subject: (brand) => `Ihr ${brand}-Konto wurde gelöscht`,
    preheader: "Wie von Ihnen gewünscht. Das passiert jetzt mit Ihren Daten.",
    heading: "Ihr Konto wurde gelöscht",
    deleted: (brand) => `Wir haben Ihr ${brand}-Konto wie gewünscht gelöscht. Das lässt sich nicht rückgängig machen.`,
    now: "Ihre Anmeldedaten (E-Mail-Adresse, Passwort, Passkeys und Zwei-Faktor-Authentifizierung) haben wir sofort gelöscht. Außerdem haben wir Ihren Namen, Ihre E-Mail-Adresse und Ihre Telefonnummer aus Ihrem Profil entfernt, Ihre Bankanbindungen getrennt und Ihre Benachrichtigungen ausgeschaltet.",
    household: "Falls Ihnen ein Haushalt gehörte, wurde er mit Ihrem Konto geschlossen, und die anderen Mitglieder haben keinen Zugriff mehr. Falls Sie Mitglied in einem anderen Haushalt waren, bleiben die Konten und Transaktionen, die Sie hinzugefügt haben, dort erhalten, aber ohne Ihren Namen und Ihre E-Mail-Adresse.",
    later: "In 30 Tagen löschen wir auch den Rest endgültig: alles aus einem geschlossenen Haushalt (Konten, Transaktionen, Budgets, Ziele, Portfolios und deren Anhänge) und den anonymisierten Datensatz Ihres Kontos. Dieser Datensatz bleibt nur bestehen, wenn ein Haushalt, in dem Sie Mitglied waren, ihn mit den von Ihnen hinzugefügten Transaktionen behält.",
    reply: "Haben Sie Fragen zu Ihren Daten? Antworten Sie auf diese E-Mail, wir helfen Ihnen gern.",
    goodbye: (brand) => `Danke, dass Sie ${brand} genutzt haben. Sie können jederzeit zurückkommen: Registrieren Sie sich einfach neu.`,
    footer: (brand) => `Sie erhalten diese E-Mail, weil Ihr ${brand}-Konto gelöscht wurde. Es ist die letzte, die wir Ihnen senden.`,
  },
};

export const getAccountDeletedSubject = (props: Pick<AccountDeletedEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getAccountDeletedPreheader = (props: Pick<AccountDeletedEmailProps, "language">) => COPY[props.language].preheader;

/**
 * Sent once, to the address the account had, after its deletion is saved. Account mail: no
 * unsubscribe, and no settings link or button, because there is no account left to sign in to.
 * Help by reply only when the server reads replies (`replyEnabled`).
 */
export default function AccountDeletedEmail(props: AccountDeletedEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const body = [t.deleted(brand), t.now, t.household, t.later, ...(props.replyEnabled ? [t.reply] : []), t.goodbye(brand)];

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
