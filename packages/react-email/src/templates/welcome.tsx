import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage, WelcomeEmailProps } from "../types";

export type { WelcomeEmailProps } from "../types";

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: (brand: string) => string;
  inbox: string;
  intro: string;
  /** The household-member variant: this account joined someone else's household through an invite. */
  joined: { cta: (brand: string) => string; intro: (owner: string, brand: string) => string; preheader: (owner: string) => string };
  openSource: (brand: string) => string;
  preheader: string;
  reply: (brand: string) => string;
  steps: { detail: string; label: string }[];
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Welcome to ${brand}`,
    preheader: "Your account is ready. Here's how to start.",
    heading: (brand) => `Welcome to ${brand}`,
    intro: "Your account is ready. Start by adding your first account, whichever way suits you:",
    steps: [
      { label: "Connect your bank", detail: "Transactions arrive on their own, every day." },
      { label: "Import a statement", detail: "A CSV or PDF from your bank's website." },
      { label: "Add an account by hand", detail: "For cash, or a bank that isn't supported yet." },
    ],
    openSource: (brand) => `${brand} is free and open source: no ads, no paid plan, and your data is never sold.`,
    inbox: "We won't fill your inbox. We only email you about your own money, such as budget alerts and your weekly summary, and you can turn any of them off in Settings.",
    reply: (brand) => `${brand} is shaped by the people who use it. Reply to this email with anything: a bug, an idea, something that didn't make sense. We read every message, and it's how the app gets better.`,
    cta: "Add your first account",
    joined: {
      preheader: (owner) => `You've joined ${owner}'s household.`,
      intro: (owner, brand) => `You've joined ${owner}'s household on ${brand}. The accounts, budgets and goals shared with you are already there.`,
      cta: (brand) => `Open ${brand}`,
    },
    footer: (brand) => `You're receiving this because you created a ${brand} account.`,
  },
  pt: {
    subject: (brand) => `Bem-vindo ao ${brand}`,
    preheader: "A tua conta está pronta. Começa por aqui.",
    heading: (brand) => `Bem-vindo ao ${brand}`,
    intro: "A tua conta está pronta. Começa por adicionar a tua primeira conta, da forma que te der mais jeito:",
    steps: [
      { label: "Liga o teu banco", detail: "Os movimentos chegam sozinhos, todos os dias." },
      { label: "Importa um extrato", detail: "Um CSV ou PDF do site do teu banco." },
      { label: "Cria uma conta à mão", detail: "Para dinheiro, ou um banco que ainda não é suportado." },
    ],
    openSource: (brand) => `O ${brand} é gratuito e de código aberto: sem anúncios, sem planos pagos, e os teus dados nunca são vendidos.`,
    inbox: "Não vamos encher a tua caixa de correio. Só te escrevemos sobre o teu dinheiro, como alertas de orçamento e o resumo semanal, e podes desligar qualquer um nas Definições.",
    reply: (brand) => `O ${brand} é feito com quem o usa. Responde a este email com o que quiseres: um erro, uma ideia, algo que não percebeste. Lemos todas as mensagens, e é assim que a app melhora.`,
    cta: "Adicionar a primeira conta",
    joined: {
      preheader: (owner) => `Juntaste-te ao agregado de ${owner}.`,
      intro: (owner, brand) => `Juntaste-te ao agregado de ${owner} no ${brand}. As contas, os orçamentos e os objetivos partilhados contigo já lá estão.`,
      cta: (brand) => `Abrir ${brand}`,
    },
    footer: (brand) => `Recebes este email porque criaste uma conta ${brand}.`,
  },
  es: {
    subject: (brand) => `Te damos la bienvenida a ${brand}`,
    preheader: "Tu cuenta está lista. Así puedes empezar.",
    heading: (brand) => `Te damos la bienvenida a ${brand}`,
    intro: "Tu cuenta está lista. Empieza por añadir tu primera cuenta, de la forma que mejor te venga:",
    steps: [
      { label: "Conecta tu banco", detail: "Los movimientos llegan solos, cada día." },
      { label: "Importa un extracto", detail: "Un CSV o PDF de la web de tu banco." },
      { label: "Añade una cuenta a mano", detail: "Para el efectivo, o un banco que todavía no es compatible." },
    ],
    openSource: (brand) => `${brand} es gratuito y de código abierto: sin anuncios, sin planes de pago, y tus datos nunca se venden.`,
    inbox: "No vamos a llenar tu bandeja de entrada. Solo te escribimos sobre tu propio dinero, como las alertas de presupuesto y tu resumen semanal, y puedes desactivar cualquiera de ellos en Configuración.",
    reply: (brand) => `${brand} se hace con quienes lo usan. Responde a este correo con lo que quieras: un error, una idea, algo que no tenía sentido. Leemos todos los mensajes, y así es como mejora la app.`,
    cta: "Añadir tu primera cuenta",
    joined: {
      preheader: (owner) => `Te has unido al hogar de ${owner}.`,
      intro: (owner, brand) => `Te has unido al hogar de ${owner} en ${brand}. Las cuentas, los presupuestos y los objetivos compartidos contigo ya están ahí.`,
      cta: (brand) => `Abrir ${brand}`,
    },
    footer: (brand) => `Recibes este correo porque creaste una cuenta de ${brand}.`,
  },
  it: {
    subject: (brand) => `Ti diamo il benvenuto in ${brand}`,
    preheader: "Il tuo account è pronto. Ecco come iniziare.",
    heading: (brand) => `Ti diamo il benvenuto in ${brand}`,
    intro: "Il tuo account è pronto. Inizia aggiungendo il tuo primo conto, nel modo che preferisci:",
    steps: [
      { label: "Collega la tua banca", detail: "I movimenti arrivano da soli, ogni giorno." },
      { label: "Importa un estratto conto", detail: "Un CSV o un PDF dal sito della tua banca." },
      { label: "Aggiungi un conto a mano", detail: "Per i contanti, o una banca non ancora supportata." },
    ],
    openSource: (brand) => `${brand} è gratuito e open source: niente pubblicità, nessun piano a pagamento, e i tuoi dati non vengono mai venduti.`,
    inbox: "Non ti riempiremo la casella di posta. Ti scriviamo solo sul tuo denaro, come gli avvisi sui budget e il riepilogo settimanale, e puoi disattivare ciascuno di essi nelle Impostazioni.",
    reply: (brand) => `${brand} cresce con chi lo usa. Rispondi a questa email con qualsiasi cosa: un bug, un'idea, qualcosa che non aveva senso. Leggiamo ogni messaggio, ed è così che l'app migliora.`,
    cta: "Aggiungi il tuo primo conto",
    joined: {
      preheader: (owner) => `Ora fai parte della famiglia di ${owner}.`,
      intro: (owner, brand) => `Ora fai parte della famiglia di ${owner} su ${brand}. I conti, i budget e gli obiettivi condivisi con te sono già lì.`,
      cta: (brand) => `Apri ${brand}`,
    },
    footer: (brand) => `Ricevi questa email perché hai creato un account ${brand}.`,
  },
  fr: {
    subject: (brand) => `Bienvenue sur ${brand}`,
    preheader: "Votre compte est prêt. Voici comment commencer.",
    heading: (brand) => `Bienvenue sur ${brand}`,
    intro: "Votre compte est prêt. Commencez par y ajouter un premier compte, avec la méthode qui vous convient :",
    steps: [
      { label: "Connecter votre banque", detail: "Les transactions arrivent automatiquement, chaque jour." },
      { label: "Importer un relevé", detail: "Un fichier CSV ou PDF téléchargé sur le site de votre banque." },
      { label: "Ajouter un compte à la main", detail: "Pour les espèces, ou une banque qui n’est pas encore prise en charge." },
    ],
    openSource: (brand) => `${brand} est gratuit et open source : pas de publicité, pas de formule payante, et vos données ne sont jamais vendues.`,
    inbox: "Nous n’encombrerons pas votre boîte de réception. Nous vous écrivons uniquement au sujet de votre argent, comme les alertes de budget et le résumé de la semaine, et vous pouvez désactiver chacun de ces e-mails dans les réglages.",
    reply: (brand) => `${brand} se construit avec les personnes qui l’utilisent. Répondez à cet e-mail pour nous faire part d’un bug, d’une idée ou d’un point peu clair. Nous lisons chaque message, et c’est ainsi que l’application s’améliore.`,
    cta: "Ajouter votre premier compte",
    joined: {
      preheader: (owner) => `Vous faites maintenant partie du même foyer que ${owner}.`,
      intro: (owner, brand) => `Vous faites maintenant partie du même foyer que ${owner} sur ${brand}. Les comptes, les budgets et les objectifs partagés avec vous y sont déjà.`,
      cta: (brand) => `Ouvrir ${brand}`,
    },
    footer: (brand) => `Vous recevez cet e-mail car vous avez créé un compte ${brand}.`,
  },
  de: {
    subject: (brand) => `Willkommen bei ${brand}`,
    preheader: "Alles ist bereit. So fangen Sie an.",
    heading: (brand) => `Willkommen bei ${brand}`,
    intro: "Alles ist bereit. Fügen Sie jetzt Ihr erstes Konto hinzu, so wie es Ihnen am besten passt:",
    steps: [
      { label: "Bank verbinden", detail: "Neue Transaktionen werden jeden Tag automatisch abgerufen." },
      { label: "Kontoauszug importieren", detail: "Eine CSV- oder PDF-Datei von der Website Ihrer Bank." },
      { label: "Konto manuell hinzufügen", detail: "Für Bargeld oder eine Bank, die noch nicht unterstützt wird." },
    ],
    openSource: (brand) => `${brand} ist kostenlos und Open Source: keine Werbung, keine Bezahlversion, und Ihre Daten werden nie verkauft.`,
    inbox: "Wir überhäufen Sie nicht mit E-Mails. Wir schreiben Ihnen nur zu Ihren eigenen Finanzen, etwa mit Budgetwarnungen und Ihrem Wochenrückblick. Jede dieser E-Mails können Sie in den Einstellungen abbestellen.",
    reply: (brand) => `${brand} entsteht gemeinsam mit den Menschen, die es nutzen. Antworten Sie auf diese E-Mail, wenn Ihnen ein Fehler auffällt, Sie eine Idee haben oder etwas unklar ist. Wir lesen jede Nachricht, und so wird die App besser.`,
    cta: "Erstes Konto hinzufügen",
    joined: {
      preheader: (owner) => `Sie gehören jetzt zum Haushalt von ${owner}.`,
      intro: (owner, brand) => `Sie gehören jetzt in ${brand} zum Haushalt von ${owner}. Die mit Ihnen geteilten Konten, Budgets und Ziele sind schon da.`,
      cta: (brand) => `${brand} öffnen`,
    },
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie sich bei ${brand} registriert haben.`,
  },
};

export const getWelcomeSubject = (props: Pick<WelcomeEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getWelcomePreheader = (props: Pick<WelcomeEmailProps, "householdOwnerName" | "language">) => {
  const owner = props.householdOwnerName?.trim();
  return owner ? COPY[props.language].joined.preheader(owner) : COPY[props.language].preheader;
};

/**
 * Sent once when an account is created. Account mail: no unsubscribe. The paragraph inviting a
 * reply appears only when the server has an inbox that reads replies (`replyEnabled`); the API
 * then sends the email with that inbox as its reply-to. An account that joined someone else's
 * household (`householdOwnerName`) finds the household's accounts already there, so it is told
 * whose household it joined instead of how to add a first account, and the button opens the app.
 */
export default function WelcomeEmail(props: WelcomeEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const owner = props.householdOwnerName?.trim();
  const intro = owner ? t.joined.intro(owner, brand) : t.intro;
  const body = [intro, t.openSource(brand), t.inbox, ...(props.replyEnabled ? [t.reply(brand)] : [])];

  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={getWelcomePreheader(props)}
      firstName={props.firstName}
      heading={t.heading(brand)}
      body={body}
      {...(owner ? {} : { steps: t.steps })}
      ctaLabel={owner ? t.joined.cta(brand) : t.cta}
      ctaUrl={props.markAction ? campaignUrl(props.ctaUrl, owner ? "welcome_home" : "welcome_setup") : props.ctaUrl}
      footer={{ kind: "account", reason: t.footer(brand), settingsUrl: props.settingsUrl }}
      brandName={brand}
    />
  );
}
