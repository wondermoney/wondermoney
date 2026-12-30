import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";

export interface GoalFirstPlanEmailProps {
  brandName?: string;
  ctaUrl: string;
  language: TransactionalEmailLanguage;
  settingsUrl: string;
  step: "budget" | "card" | "goal" | "portfolio";
  unsubscribeUrl: string;
}

type PlanCopy = Record<GoalFirstPlanEmailProps["step"], { heading: string; body: string; cta: string }>;

export const COPY: Record<TransactionalEmailLanguage, PlanCopy & { footer: string; unsubscribe: string }> = {
  en: {
    budget: {
      heading: "Build a budget from your spending",
      body: "Start with one category you use often. As you set up your budget, you can review suggestions when there’s enough spending history.",
      cta: "Create a budget",
    },
    card: {
      heading: "Keep track of your credit card",
      body: "Add your card as an account and set its statement and payment dates. You can then check when your next payment is due.",
      cta: "Add a credit card",
    },
    goal: {
      heading: "Choose your first goal",
      body: "Pick something to save for or a debt to pay off. Set a target so you can follow your progress.",
      cta: "Create a goal",
    },
    portfolio: {
      heading: "See your investments in one place",
      body: "Create a portfolio and add your first investment to see how its value changes over time.",
      cta: "Create a portfolio",
    },
    footer: "You’re receiving this one-time tip to help you get started.",
    unsubscribe: "Unsubscribe from tips to get started",
  },
  pt: {
    budget: {
      heading: "Cria um orçamento a partir das tuas despesas",
      body: "Começa por uma categoria que uses com frequência. Ao criares o orçamento, podes rever sugestões se já houver histórico de despesas suficiente.",
      cta: "Criar um orçamento",
    },
    card: {
      heading: "Acompanha o teu cartão de crédito",
      body: "Adiciona o cartão como uma conta e define as datas de fecho do extrato e de pagamento. Assim podes consultar a data do próximo pagamento.",
      cta: "Adicionar um cartão de crédito",
    },
    goal: {
      heading: "Escolhe o teu primeiro objetivo",
      body: "Escolhe para que queres poupar ou uma dívida que queiras pagar. Define uma meta para acompanhares o teu progresso.",
      cta: "Criar um objetivo",
    },
    portfolio: {
      heading: "Vê os teus investimentos num só lugar",
      body: "Cria um portefólio e adiciona o teu primeiro investimento para veres como evolui o seu valor.",
      cta: "Criar um portefólio",
    },
    footer: "Recebes esta dica uma única vez para te ajudar a começar.",
    unsubscribe: "Deixar de receber dicas para começar",
  },
  es: {
    budget: {
      heading: "Crea un presupuesto a partir de tus gastos",
      body: "Empieza con una categoría que uses a menudo. Al crear el presupuesto, podrás revisar sugerencias si hay suficiente historial de gastos.",
      cta: "Crear un presupuesto",
    },
    card: {
      heading: "Lleva el control de tu tarjeta de crédito",
      body: "Añade la tarjeta como una cuenta y define las fechas de cierre y de pago. Así podrás consultar cuándo vence el próximo pago.",
      cta: "Añadir una tarjeta de crédito",
    },
    goal: {
      heading: "Elige tu primer objetivo",
      body: "Elige algo para lo que quieras ahorrar o una deuda que quieras saldar. Fija una meta para seguir tu progreso.",
      cta: "Crear un objetivo",
    },
    portfolio: {
      heading: "Ve tus inversiones en un solo lugar",
      body: "Crea una cartera y añade tu primera inversión para ver cómo cambia su valor con el tiempo.",
      cta: "Crear una cartera",
    },
    footer: "Recibes este consejo una sola vez para ayudarte a empezar.",
    unsubscribe: "Dejar de recibir consejos para empezar",
  },
  it: {
    budget: {
      heading: "Crea un budget dalle tue spese",
      body: "Inizia da una categoria che usi spesso. Quando crei il budget, puoi esaminare i suggerimenti se ci sono abbastanza dati sulle spese passate.",
      cta: "Crea un budget",
    },
    card: {
      heading: "Tieni sotto controllo la tua carta di credito",
      body: "Aggiungi la carta come conto e imposta le date di chiusura dell’estratto conto e di pagamento. Potrai vedere quando scade il prossimo pagamento.",
      cta: "Aggiungi una carta di credito",
    },
    goal: {
      heading: "Scegli il tuo primo obiettivo",
      body: "Scegli per cosa risparmiare o quale debito estinguere. Fissa un traguardo per seguire i tuoi progressi.",
      cta: "Crea un obiettivo",
    },
    portfolio: {
      heading: "Vedi i tuoi investimenti in un unico posto",
      body: "Crea un portafoglio e aggiungi il tuo primo investimento per vedere come cambia il suo valore nel tempo.",
      cta: "Crea un portafoglio",
    },
    footer: "Ricevi questo consiglio una sola volta per aiutarti a iniziare.",
    unsubscribe: "Annulla l'iscrizione ai consigli per iniziare",
  },
  fr: {
    budget: {
      heading: "Créez un budget à partir de vos dépenses",
      body: "Commencez par une catégorie que vous utilisez souvent. En créant le budget, vous pourrez consulter des suggestions si votre historique de dépenses est suffisant.",
      cta: "Créer un budget",
    },
    card: {
      heading: "Suivez votre carte de crédit",
      body: "Ajoutez la carte comme compte et indiquez les dates de clôture du relevé et de paiement. Vous pourrez alors consulter la date du prochain paiement.",
      cta: "Ajouter une carte de crédit",
    },
    goal: {
      heading: "Choisissez votre premier objectif",
      body: "Choisissez un projet pour lequel épargner ou une dette à rembourser. Fixez une cible pour suivre vos progrès.",
      cta: "Créer un objectif",
    },
    portfolio: {
      heading: "Retrouvez vos investissements au même endroit",
      body: "Créez un portefeuille et ajoutez votre premier investissement pour suivre l’évolution de sa valeur.",
      cta: "Créer un portefeuille",
    },
    footer: "Vous recevez ce conseil une seule fois pour vous aider à démarrer.",
    unsubscribe: "Se désabonner des conseils de prise en main",
  },
  de: {
    budget: {
      heading: "Erstellen Sie ein Budget anhand Ihrer Ausgaben",
      body: "Beginnen Sie mit einer Kategorie, die Sie oft verwenden. Beim Einrichten können Sie Vorschläge ansehen, sobald genug Ausgaben vorliegen.",
      cta: "Budget erstellen",
    },
    card: {
      heading: "Behalten Sie Ihre Kreditkarte im Blick",
      body: "Fügen Sie Ihre Karte als Konto hinzu und legen Sie Abrechnungstag und Fälligkeit fest. Dann sehen Sie, wann die nächste Zahlung fällig ist.",
      cta: "Kreditkarte hinzufügen",
    },
    goal: {
      heading: "Wählen Sie Ihr erstes Ziel",
      body: "Worauf möchten Sie sparen, oder welche Schulden möchten Sie abbezahlen? Legen Sie einen Zielbetrag fest, um Ihren Fortschritt zu verfolgen.",
      cta: "Ziel erstellen",
    },
    portfolio: {
      heading: "Alle Ihre Investments an einem Ort",
      body: "Erstellen Sie ein Portfolio und fügen Sie Ihr erstes Investment hinzu, um die Wertentwicklung zu verfolgen.",
      cta: "Portfolio erstellen",
    },
    footer: "Sie erhalten diesen Tipp einmalig. Er soll Ihnen den Einstieg erleichtern.",
    unsubscribe: "Tipps für den Einstieg abbestellen",
  },
};

export default function GoalFirstPlanEmail(props: GoalFirstPlanEmailProps) {
  const t = COPY[props.language];
  const plan = t[props.step];
  return (
    <LifecycleNudgeLayout
      language={props.language}
      preview={plan.body}
      heading={plan.heading}
      body={[plan.body]}
      ctaLabel={plan.cta}
      ctaUrl={campaignUrl(props.ctaUrl, "goal_first_plan")}
      footer={{ kind: "notification", reason: t.footer, settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={resolveBrandName(props.brandName)}
    />
  );
}
