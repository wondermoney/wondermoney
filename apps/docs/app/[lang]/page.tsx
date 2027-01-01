import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocale, type Locale } from '@/lib/i18n';
import { AnalyticsSettings } from '@/components/analytics';
import { TranslationNote } from '@/components/translation-note';
import { absoluteUrl, homeLanguageAlternates, homePath } from '@/lib/metadata';

type LandingLink = {
  title: string;
  description?: string;
  href: string;
};

function localizedHref(lang: Locale, href: string) {
  return `/${lang}${href.startsWith('/') ? href : `/${href}`}`;
}

const panel = 'rounded-lg border border-fd-border bg-fd-background p-4 sm:p-6';
const action = 'inline-flex min-h-11 items-center justify-center rounded-md px-4 py-2 text-center text-sm font-medium transition';
const primaryAction = `${action} bg-fd-primary text-fd-primary-foreground hover:opacity-90`;
const secondaryAction = `${action} border border-fd-border text-fd-foreground hover:bg-fd-accent/40`;

function CardLink({ lang, link }: { lang: Locale; link: LandingLink }) {
  return (
    <Link
      href={localizedHref(lang, link.href)}
      className="group block h-full rounded-lg border border-fd-border bg-fd-background p-4 transition hover:border-fd-foreground/20 hover:bg-fd-accent/30"
    >
      <h3 className="text-base font-semibold text-fd-foreground group-hover:text-fd-primary">{link.title}</h3>
      {link.description ? <p className="mt-2 text-sm leading-6 text-fd-muted-foreground">{link.description}</p> : null}
    </Link>
  );
}

function PathStep({ lang, index, link }: { lang: Locale; index: number; link: LandingLink }) {
  return (
    <li>
      <Link href={localizedHref(lang, link.href)} className="-mx-2 flex min-h-11 items-center gap-3 rounded-md p-2 transition hover:bg-fd-accent/30">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-fd-border text-xs font-semibold text-fd-foreground">
          {index}
        </span>
        <span className="text-sm font-medium leading-6 text-fd-foreground">{link.title}</span>
      </Link>
    </li>
  );
}

type LandingCopy = {
  eyebrow: string;
  title: string;
  description: string;
  primaryCta: string;
  secondaryCta: string;
  tasksTitle: string;
  tasks: LandingLink[];
  pathTitle: string;
  pathDescription: string;
  pathSteps: LandingLink[];
  popularTitle: string;
  popularLinks: LandingLink[];
  supportTitle: string;
  supportDescription: string;
  supportCta: string;
  mainSiteCta: string;
};

const copy: Record<Locale, LandingCopy> = {
  en: {
    eyebrow: 'WonderMoney Docs',
    title: 'What do you need help with?',
    description:
      'Find the right guide for setup, account data, budgets, portfolio metrics, households, security, and troubleshooting.',
    primaryCta: 'Start with setup guide',
    secondaryCta: 'Open all docs',
    tasksTitle: 'Choose a task',
    tasks: [
      {
        title: 'Get started',
        description: 'Create your account, sign in, and understand the dashboard basics.',
        href: '/docs/start-here',
      },
      {
        title: 'Connect or import account data',
        description: 'Connect banks, add manual accounts, import CSV files, and review transactions.',
        href: '/docs/accounts-transactions',
      },
      {
        title: 'Plan your budget',
        description: 'Use envelope-style budgeting, choose categories, and track monthly spending.',
        href: '/docs/budgets',
      },
      {
        title: 'Understand portfolio numbers',
        description: 'Learn portfolio value, returns, allocation, benchmarks, and currency effects.',
        href: '/docs/portfolio-investments/portfolio-metrics-explained',
      },
      {
        title: 'Fix a problem',
        description: 'Troubleshoot sign-in, bank connections, imports, budgets, and portfolio issues.',
        href: '/docs/troubleshooting',
      },
      {
        title: 'Share with your household',
        description: 'Invite the people you live with, choose their roles, and keep accounts private.',
        href: '/docs/household',
      },
      {
        title: 'Manage security and privacy',
        description: 'Review privacy settings, read-only access, and two-factor authentication.',
        href: '/docs/settings-security-privacy',
      },
    ],
    pathTitle: 'Recommended setup path',
    pathDescription: 'New to WonderMoney? Follow this order to start by adding the most useful data.',
    pathSteps: [
      { title: 'Connect your first account', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Understand transactions', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Budget with envelopes', href: '/docs/budgets/envelope-method' },
      { title: 'Understand portfolio metrics', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
    ],
    popularTitle: 'Popular articles',
    popularLinks: [
      { title: 'Create an account', href: '/docs/start-here/create-account' },
      { title: 'Connect your first bank account', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Understand transactions', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Budgeting with the envelope method', href: '/docs/budgets/envelope-method' },
      { title: 'Portfolio metrics explained', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
      { title: 'Glossary', href: '/docs/glossary' },
      { title: 'Contact support', href: '/docs/troubleshooting/contact-support' },
    ],
    supportTitle: 'Still stuck?',
    supportDescription: 'If the docs do not answer your question, contact support or return to the main WonderMoney site.',
    supportCta: 'Contact support',
    mainSiteCta: 'Visit WonderMoney',
  },
  pt: {
    eyebrow: 'Documentação WonderMoney',
    title: 'Em que precisas de ajuda?',
    description:
      'Encontra o guia certo para configuração, dados de contas, orçamentos, métricas de carteira, agregado familiar, segurança e resolução de problemas.',
    primaryCta: 'Começar pelo guia inicial',
    secondaryCta: 'Abrir toda a documentação',
    tasksTitle: 'Escolhe uma tarefa',
    tasks: [
      {
        title: 'Começar',
        description: 'Cria a conta, inicia sessão e percebe as bases do painel.',
        href: '/docs/start-here',
      },
      {
        title: 'Ligar ou importar dados de contas',
        description: 'Liga bancos, adiciona contas manuais, importa ficheiros CSV e revê movimentos.',
        href: '/docs/accounts-transactions',
      },
      {
        title: 'Planear o orçamento',
        description: 'Usa o método dos envelopes, escolhe categorias e acompanha os gastos mensais.',
        href: '/docs/budgets',
      },
      {
        title: 'Compreender os valores da carteira',
        description: 'Vê o valor da carteira, rentabilidades, distribuição, índices de referência e efeitos cambiais.',
        href: '/docs/portfolio-investments/portfolio-metrics-explained',
      },
      {
        title: 'Resolver um problema',
        description: 'Resolve problemas de acesso, ligações bancárias, importações, orçamentos e carteira.',
        href: '/docs/troubleshooting',
      },
      {
        title: 'Partilhar com o teu agregado',
        description: 'Convida as pessoas com quem vives, escolhe as suas funções e mantém contas privadas.',
        href: '/docs/household',
      },
      {
        title: 'Gerir segurança e privacidade',
        description: 'Vê as definições de privacidade, acesso apenas de leitura e autenticação de dois fatores.',
        href: '/docs/settings-security-privacy',
      },
    ],
    pathTitle: 'Caminho recomendado',
    pathDescription: 'Estás a começar no WonderMoney? Segue esta ordem para começares pelos dados mais úteis.',
    pathSteps: [
      { title: 'Ligar a primeira conta', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Compreender movimentos', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Orçamentar com envelopes', href: '/docs/budgets/envelope-method' },
      { title: 'Compreender métricas da carteira', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
    ],
    popularTitle: 'Artigos populares',
    popularLinks: [
      { title: 'Criar uma conta', href: '/docs/start-here/create-account' },
      { title: 'Ligar a primeira conta bancária', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Compreender movimentos', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Orçamentar com o método dos envelopes', href: '/docs/budgets/envelope-method' },
      { title: 'Métricas da carteira explicadas', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
      { title: 'Glossário', href: '/docs/glossary' },
      { title: 'Contactar suporte', href: '/docs/troubleshooting/contact-support' },
    ],
    supportTitle: 'Ainda precisas de ajuda?',
    supportDescription:
      'Se a documentação não responder à tua pergunta, contacta o suporte ou volta ao site principal do WonderMoney.',
    supportCta: 'Contactar suporte',
    mainSiteCta: 'Visitar WonderMoney',
  },
  es: {
    eyebrow: 'Documentación de WonderMoney',
    title: '¿En qué necesitas ayuda?',
    description:
      'Encuentra la guía adecuada para la configuración, datos de cuentas, presupuestos, métricas de cartera, hogar, seguridad y resolución de problemas.',
    primaryCta: 'Empezar por la guía inicial',
    secondaryCta: 'Abrir toda la documentación',
    tasksTitle: 'Elige una tarea',
    tasks: [
      {
        title: 'Empezar',
        description: 'Crea la cuenta, inicia sesión y entiende los aspectos básicos del panel.',
        href: '/docs/start-here',
      },
      {
        title: 'Conectar o importar datos de cuentas',
        description: 'Conecta bancos, añade cuentas manuales, importa archivos CSV y revisa movimientos.',
        href: '/docs/accounts-transactions',
      },
      {
        title: 'Planificar el presupuesto',
        description: 'Usa el método de sobres, elige categorías y haz seguimiento del gasto mensual.',
        href: '/docs/budgets',
      },
      {
        title: 'Entender los valores de la cartera',
        description: 'Consulta el valor de la cartera, rentabilidades, distribución, índices de referencia y efectos cambiarios.',
        href: '/docs/portfolio-investments/portfolio-metrics-explained',
      },
      {
        title: 'Resolver un problema',
        description: 'Soluciona problemas de acceso, conexiones bancarias, importaciones, presupuestos y cartera.',
        href: '/docs/troubleshooting',
      },
      {
        title: 'Compartir con tu hogar',
        description: 'Invita a las personas con las que vives, elige sus roles y mantén cuentas privadas.',
        href: '/docs/household',
      },
      {
        title: 'Gestionar seguridad y privacidad',
        description: 'Consulta ajustes de privacidad, acceso de solo lectura y autenticación de dos factores.',
        href: '/docs/settings-security-privacy',
      },
    ],
    pathTitle: 'Camino recomendado',
    pathDescription: '¿Empiezas con WonderMoney? Sigue este orden para empezar añadiendo los datos más útiles.',
    pathSteps: [
      { title: 'Conectar la primera cuenta', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Entender los movimientos', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Presupuestar con sobres', href: '/docs/budgets/envelope-method' },
      { title: 'Entender las métricas de la cartera', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
    ],
    popularTitle: 'Artículos populares',
    popularLinks: [
      { title: 'Crear una cuenta', href: '/docs/start-here/create-account' },
      { title: 'Conectar la primera cuenta bancaria', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Entender los movimientos', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Presupuestar con el método de sobres', href: '/docs/budgets/envelope-method' },
      { title: 'Métricas de cartera explicadas', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
      { title: 'Glosario', href: '/docs/glossary' },
      { title: 'Contactar con soporte', href: '/docs/troubleshooting/contact-support' },
    ],
    supportTitle: '¿Aún necesitas ayuda?',
    supportDescription:
      'Si la documentación no responde a tu pregunta, contacta con el soporte o vuelve al sitio principal de WonderMoney.',
    supportCta: 'Contactar con soporte',
    mainSiteCta: 'Visitar WonderMoney',
  },
  it: {
    eyebrow: 'Documentazione di WonderMoney',
    title: 'Di cosa hai bisogno?',
    description:
      'Trova la guida giusta per configurazione, dati dei conti, budget, metriche del portafoglio, famiglia, sicurezza e risoluzione dei problemi.',
    primaryCta: 'Comincia dalla guida iniziale',
    secondaryCta: 'Apri tutta la documentazione',
    tasksTitle: "Scegli un'attività",
    tasks: [
      {
        title: 'Per iniziare',
        description: "Crea l'account, accedi e scopri le basi della dashboard.",
        href: '/docs/start-here',
      },
      {
        title: 'Collega o importa i dati dei conti',
        description: 'Collega le banche, aggiungi conti manuali, importa file CSV e rivedi le transazioni.',
        href: '/docs/accounts-transactions',
      },
      {
        title: 'Pianifica il budget',
        description: 'Usa il metodo delle buste, scegli le categorie e segui le spese di ogni mese.',
        href: '/docs/budgets',
      },
      {
        title: 'Capisci i numeri del portafoglio',
        description: 'Valore del portafoglio, rendimenti, allocazione, benchmark ed effetti del cambio.',
        href: '/docs/portfolio-investments/portfolio-metrics-explained',
      },
      {
        title: 'Risolvi un problema',
        description: 'Problemi di accesso, connessioni bancarie, importazioni, budget e portafoglio.',
        href: '/docs/troubleshooting',
      },
      {
        title: 'Condividi con la tua famiglia',
        description: 'Invita le persone con cui vivi, scegli i loro ruoli e tieni privati i conti che vuoi.',
        href: '/docs/household',
      },
      {
        title: 'Gestisci sicurezza e privacy',
        description: "Impostazioni di privacy, accesso in sola lettura e autenticazione a due fattori.",
        href: '/docs/settings-security-privacy',
      },
    ],
    pathTitle: 'Percorso consigliato',
    pathDescription: 'È la prima volta che usi WonderMoney? Segui questo ordine per cominciare dai dati più utili.',
    pathSteps: [
      { title: 'Collega il primo conto', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Capisci le transazioni', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Fai il budget con le buste', href: '/docs/budgets/envelope-method' },
      { title: 'Capisci le metriche del portafoglio', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
    ],
    popularTitle: 'Articoli più letti',
    popularLinks: [
      { title: 'Crea un account', href: '/docs/start-here/create-account' },
      { title: 'Collega il primo conto bancario', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Capisci le transazioni', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Il budget con il metodo delle buste', href: '/docs/budgets/envelope-method' },
      { title: 'Le metriche del portafoglio spiegate', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
      { title: 'Glossario', href: '/docs/glossary' },
      { title: "Contatta l'assistenza", href: '/docs/troubleshooting/contact-support' },
    ],
    supportTitle: 'Hai ancora bisogno di aiuto?',
    supportDescription:
      "Se la documentazione non risponde alla tua domanda, contatta l'assistenza o torna al sito principale di WonderMoney.",
    supportCta: "Contatta l'assistenza",
    mainSiteCta: 'Vai a WonderMoney',
  },
  de: {
    eyebrow: 'WonderMoney-Dokumentation',
    title: 'Wobei brauchen Sie Hilfe?',
    description:
      'Finden Sie die passende Anleitung zu Einrichtung, Konten, Budgets, Portfolio-Kennzahlen, Haushalt, Sicherheit und Problemen.',
    primaryCta: 'Mit der Einrichtung beginnen',
    secondaryCta: 'Alle Themen öffnen',
    tasksTitle: 'Was möchten Sie tun?',
    tasks: [
      {
        title: 'Erste Schritte',
        description: 'Registrieren Sie sich, melden Sie sich an und lernen Sie das Dashboard kennen.',
        href: '/docs/start-here',
      },
      {
        title: 'Konten verbinden oder importieren',
        description: 'Verbinden Sie Banken, legen Sie Konten selbst an, importieren Sie CSV-Dateien und prüfen Sie Transaktionen.',
        href: '/docs/accounts-transactions',
      },
      {
        title: 'Budget planen',
        description: 'Planen Sie mit der Umschlagmethode, wählen Sie Kategorien und verfolgen Sie die Ausgaben jedes Monats.',
        href: '/docs/budgets',
      },
      {
        title: 'Portfolio-Kennzahlen verstehen',
        description: 'Portfoliowert, Renditen, Verteilung, Benchmarks und Währungseffekte.',
        href: '/docs/portfolio-investments/portfolio-metrics-explained',
      },
      {
        title: 'Ein Problem lösen',
        description: 'Hilfe bei Anmeldung, Bankanbindungen, Importen, Budgets und Portfolios.',
        href: '/docs/troubleshooting',
      },
      {
        title: 'Mit dem Haushalt teilen',
        description: 'Laden Sie die Menschen ein, mit denen Sie zusammenleben, wählen Sie ihre Rollen und halten Sie Konten privat.',
        href: '/docs/household',
      },
      {
        title: 'Sicherheit und Datenschutz',
        description: 'Datenschutzeinstellungen, reiner Lesezugriff und Zwei-Faktor-Authentifizierung.',
        href: '/docs/settings-security-privacy',
      },
    ],
    pathTitle: 'Empfohlene Reihenfolge',
    pathDescription: 'Neu bei WonderMoney? So beginnen Sie mit den Daten, die am meisten bringen.',
    pathSteps: [
      { title: 'Erstes Konto verbinden', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Transaktionen verstehen', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Mit der Umschlagmethode planen', href: '/docs/budgets/envelope-method' },
      { title: 'Portfolio-Kennzahlen verstehen', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
    ],
    popularTitle: 'Oft gelesen',
    popularLinks: [
      { title: 'Registrieren', href: '/docs/start-here/create-account' },
      { title: 'Erstes Bankkonto verbinden', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Transaktionen verstehen', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Mit der Umschlagmethode planen', href: '/docs/budgets/envelope-method' },
      { title: 'Portfolio-Kennzahlen erklärt', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
      { title: 'Glossar', href: '/docs/glossary' },
      { title: 'Support kontaktieren', href: '/docs/troubleshooting/contact-support' },
    ],
    supportTitle: 'Noch Fragen?',
    supportDescription:
      'Wenn Sie hier keine Antwort finden, kontaktieren Sie den Support oder gehen Sie zurück zur Website von WonderMoney.',
    supportCta: 'Support kontaktieren',
    mainSiteCta: 'Zu WonderMoney',
  },
  fr: {
    eyebrow: 'Documentation de WonderMoney',
    title: 'Comment pouvons-nous vous aider ?',
    description:
      'Trouvez le bon guide pour la prise en main, les comptes, les budgets, les chiffres du portefeuille, le foyer, la sécurité et la résolution des problèmes.',
    primaryCta: 'Commencer la configuration',
    secondaryCta: 'Voir tous les sujets',
    tasksTitle: 'Que voulez-vous faire ?',
    tasks: [
      {
        title: 'Premiers pas',
        description: 'Créez un compte, connectez-vous et découvrez le tableau de bord.',
        href: '/docs/start-here',
      },
      {
        title: 'Connecter ou importer des comptes',
        description: 'Connectez vos banques, ajoutez des comptes manuels, importez des fichiers CSV et vérifiez les transactions.',
        href: '/docs/accounts-transactions',
      },
      {
        title: 'Prévoir un budget',
        description: 'Suivez la méthode des enveloppes, choisissez des catégories et gardez un œil sur les dépenses du mois.',
        href: '/docs/budgets',
      },
      {
        title: 'Comprendre les chiffres du portefeuille',
        description: 'Valeur du portefeuille, rendements, répartition, indices de référence et effets de change.',
        href: '/docs/portfolio-investments/portfolio-metrics-explained',
      },
      {
        title: 'Résoudre un problème',
        description: 'De l’aide pour la connexion à votre compte, les connexions bancaires, les imports, les budgets et les portefeuilles.',
        href: '/docs/troubleshooting',
      },
      {
        title: 'Partager avec votre foyer',
        description: 'Invitez les personnes avec qui vous vivez, choisissez leurs rôles et gardez des comptes privés.',
        href: '/docs/household',
      },
      {
        title: 'Sécurité et confidentialité',
        description: 'Réglages de confidentialité, accès en lecture seule et authentification à deux facteurs.',
        href: '/docs/settings-security-privacy',
      },
    ],
    pathTitle: 'Ordre conseillé',
    pathDescription: 'Vous découvrez WonderMoney ? Commencez par les données les plus utiles.',
    pathSteps: [
      { title: 'Connecter votre premier compte', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Comprendre les transactions', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Suivre la méthode des enveloppes', href: '/docs/budgets/envelope-method' },
      { title: 'Comprendre les chiffres du portefeuille', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
    ],
    popularTitle: 'Souvent consultés',
    popularLinks: [
      { title: 'Créer un compte', href: '/docs/start-here/create-account' },
      { title: 'Connecter votre premier compte bancaire', href: '/docs/start-here/connect-first-bank-account' },
      { title: 'Comprendre les transactions', href: '/docs/accounts-transactions/understand-transactions' },
      { title: 'Suivre la méthode des enveloppes', href: '/docs/budgets/envelope-method' },
      { title: 'Comprendre les chiffres du portefeuille', href: '/docs/portfolio-investments/portfolio-metrics-explained' },
      { title: 'Glossaire', href: '/docs/glossary' },
      { title: 'Contacter l’assistance', href: '/docs/troubleshooting/contact-support' },
    ],
    supportTitle: 'Encore une question ?',
    supportDescription:
      'Si vous ne trouvez pas de réponse ici, contactez l’assistance ou retournez sur le site de WonderMoney.',
    supportCta: 'Contacter l’assistance',
    mainSiteCta: 'Aller sur WonderMoney',
  },
};

export async function generateMetadata({ params }: PageProps<'/[lang]'>): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();

  const localeCopy = copy[lang];

  return {
    title: localeCopy.title,
    description: localeCopy.description,
    alternates: {
      canonical: absoluteUrl(homePath(lang)),
      languages: homeLanguageAlternates(),
    },
    openGraph: {
      title: localeCopy.title,
      description: localeCopy.description,
      url: absoluteUrl(homePath(lang)),
    },
    twitter: {
      title: localeCopy.title,
      description: localeCopy.description,
    },
  };
}

export default async function HomePage({ params }: PageProps<'/[lang]'>) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();

  const localeCopy = copy[lang];

  return (
    <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-16">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 sm:gap-12">
        <section className={panel}>
          <p className="text-sm font-medium text-fd-muted-foreground">{localeCopy.eyebrow}</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-fd-foreground sm:text-6xl">{localeCopy.title}</h1>
          <p className="mt-4 max-w-3xl text-base leading-7 text-fd-muted-foreground sm:text-lg">{localeCopy.description}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link
              href={localizedHref(lang, '/docs/start-here')}
              className={primaryAction}
            >
              {localeCopy.primaryCta}
            </Link>
            <Link
              href={localizedHref(lang, '/docs')}
              className={secondaryAction}
            >
              {localeCopy.secondaryCta}
            </Link>
          </div>
        </section>

        <section>
          <h2 className="mb-4 text-2xl font-semibold text-fd-foreground">{localeCopy.tasksTitle}</h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {localeCopy.tasks.map((task) => (
              <li key={task.title}>
                <CardLink lang={lang} link={task} />
              </li>
            ))}
          </ul>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <div className={panel}>
            <h2 className="text-2xl font-semibold text-fd-foreground">{localeCopy.pathTitle}</h2>
            <p className="mt-3 text-sm leading-6 text-fd-muted-foreground">{localeCopy.pathDescription}</p>
            <ol className="mt-6 space-y-2">
              {localeCopy.pathSteps.map((step, index) => (
                <PathStep key={step.title} lang={lang} index={index + 1} link={step} />
              ))}
            </ol>
          </div>

          <div className={panel}>
            <h2 className="text-2xl font-semibold text-fd-foreground">{localeCopy.popularTitle}</h2>
            <ul className="mt-4 divide-y divide-fd-border">
              {localeCopy.popularLinks.map((link) => (
                <li key={link.title}>
                  <Link
                    href={localizedHref(lang, link.href)}
                    className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-md px-2 py-3 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent/30"
                  >
                    <span>{link.title}</span>
                    <span aria-hidden="true">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={panel}>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-2xl font-semibold text-fd-foreground">{localeCopy.supportTitle}</h2>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-fd-muted-foreground">{localeCopy.supportDescription}</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link
                href={localizedHref(lang, '/docs/troubleshooting/contact-support')}
                className={primaryAction}
              >
                {localeCopy.supportCta}
              </Link>
              <Link
                href="https://wonder.money"
                className={secondaryAction}
              >
                {localeCopy.mainSiteCta}
              </Link>
            </div>
          </div>
        </section>

        <footer className="flex flex-col gap-4">
          <TranslationNote locale={lang} />
          <AnalyticsSettings locale={lang} />
        </footer>
      </div>
    </main>
  );
}
