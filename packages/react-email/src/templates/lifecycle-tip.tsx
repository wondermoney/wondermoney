import { campaignUrl } from "../campaign-url";
import { LifecycleNudgeLayout } from "../components/LifecycleNudgeLayout";
import type { TransactionalEmailLanguage } from "../types";
import { COPY as TIPS } from "./activation-nudge";
import { COPY as IMPORTS } from "./import-reminder";

/** No name, account, activity or setup state goes to an unconfirmed address. */
export interface LifecycleTipEmailProps {
  brandName?: string;
  campaign: "activation_first_account" | "activation_last_reminder" | "first_data" | "goal_first_plan" | "while_away" | "import_reminder";
  ctaUrl: string;
  /** True when the server can import files: the tip for getting started then names the import too. */
  importAvailable?: boolean;
  language: TransactionalEmailLanguage;
  replyEnabled?: boolean;
  settingsUrl: string;
  unsubscribeUrl: string;
}

type LanguageCopy = Record<LifecycleTipEmailProps["campaign"], [heading: string, tip: string]> & {
  /** The `activation_first_account` tip on a server that imports files. */
  activationImport: string;
  cta: string;
  footer: string;
};

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    activation_first_account: ["Ways to get started", "Open Accounts to connect a bank or add an account by hand."],
    activationImport: "Open Accounts to connect a bank, import a statement or add an account by hand.",
    activation_last_reminder: ["Try a manual entry", "To track a purchase without connecting a bank, open an account and add a transaction by hand."],
    first_data: ["How to review transactions", "Open an account or portfolio and compare the transactions with your statement. Check the dates and look for missing entries."],
    goal_first_plan: ["Make a plan for your spending", "Start with a category you use often. On Home, open the setup steps to create a budget."],
    while_away: ["Check spending by category", "Open the transaction list and check the categories. Changing a category updates your spending reports."],
    import_reminder: ["How to import a statement", "Download a statement from your bank, then open Accounts and choose the account to import it into."],
    cta: "Open the app",
    footer: "This address is subscribed to these emails. You can turn them off below.",
  },
  pt: {
    activation_first_account: ["Como começar", "Abre Contas para ligares um banco ou adicionares uma conta à mão."],
    activationImport: "Abre Contas para ligares um banco, importares um extrato ou adicionares uma conta à mão.",
    activation_last_reminder: ["Regista uma compra à mão", "Para registares uma compra sem ligares o banco, abre uma conta e adiciona uma transação à mão."],
    first_data: ["Como rever as transações", "Abre uma conta ou carteira e compara as transações com o extrato. Confirma as datas e vê se falta algum movimento."],
    goal_first_plan: ["Planeia as tuas despesas", "Começa por uma categoria que uses com frequência. Na página inicial, abre os passos de configuração para criar um orçamento."],
    while_away: ["Revê os gastos por categoria", "Abre a lista de transações e confirma as categorias. Quando alteras uma categoria, os relatórios de gastos são atualizados."],
    import_reminder: ["Como importar um extrato", "Descarrega um extrato do teu banco, abre Contas e escolhe a conta para onde o queres importar."],
    cta: "Abrir a app",
    footer: "Este endereço está inscrito para receber estes emails. Podes deixar de os receber na ligação abaixo.",
  },
  es: {
    activation_first_account: ["Cómo empezar", "Abre Cuentas para conectar un banco o añadir una cuenta a mano."],
    activationImport: "Abre Cuentas para conectar un banco, importar un extracto o añadir una cuenta a mano.",
    activation_last_reminder: ["Registra una compra a mano", "Para registrar una compra sin conectar el banco, abre una cuenta y añade una transacción a mano."],
    first_data: ["Cómo revisar las transacciones", "Abre una cuenta o una cartera y compara las transacciones con el extracto. Revisa las fechas y comprueba si falta algún movimiento."],
    goal_first_plan: ["Planifica tus gastos", "Empieza con una categoría que uses a menudo. En Inicio, abre los pasos de configuración para crear un presupuesto."],
    while_away: ["Revisa los gastos por categoría", "Abre la lista de transacciones y revisa las categorías. Al cambiar una categoría se actualizan los informes de gastos."],
    import_reminder: ["Cómo importar un extracto", "Descarga un extracto de tu banco, abre Cuentas y elige la cuenta a la que quieres importarlo."],
    cta: "Abrir la aplicación",
    footer: "Esta dirección está suscrita a estos correos. Puedes darte de baja con el enlace de abajo.",
  },
  it: {
    activation_first_account: ["Come iniziare", "Apri Conti per collegare una banca o aggiungere un conto a mano."],
    activationImport: "Apri Conti per collegare una banca, importare un estratto conto o aggiungere un conto a mano.",
    activation_last_reminder: ["Registra un acquisto a mano", "Per registrare un acquisto senza collegare la banca, apri un conto e aggiungi una transazione a mano."],
    first_data: ["Come controllare le transazioni", "Apri un conto o un portafoglio e confronta le transazioni con l’estratto conto. Verifica le date e controlla se manca qualche movimento."],
    goal_first_plan: ["Pianifica le tue spese", "Inizia da una categoria che usi spesso. Nella pagina iniziale, apri i passaggi di configurazione per creare un budget."],
    while_away: ["Controlla le spese per categoria", "Apri la lista delle transazioni e verifica le categorie. Quando cambi una categoria, i report sulle spese si aggiornano."],
    import_reminder: ["Come importare un estratto conto", "Scarica un estratto conto dalla tua banca, apri Conti e scegli il conto in cui importarlo."],
    cta: "Apri l’app",
    footer: "Questo indirizzo è iscritto a queste email. Puoi annullare l’iscrizione con il link qui sotto.",
  },
  fr: {
    activation_first_account: ["Comment démarrer", "Ouvrez Comptes pour connecter une banque ou ajouter un compte à la main."],
    activationImport: "Ouvrez Comptes pour connecter une banque, importer un relevé ou ajouter un compte à la main.",
    activation_last_reminder: ["Saisir un achat à la main", "Pour enregistrer un achat sans connecter de banque, ouvrez un compte et ajoutez une transaction à la main."],
    first_data: ["Comment vérifier les transactions", "Ouvrez un compte ou un portefeuille et comparez les transactions au relevé. Vérifiez les dates et repérez les opérations manquantes."],
    goal_first_plan: ["Planifiez vos dépenses", "Commencez par une catégorie que vous utilisez souvent. Sur la page d’accueil, ouvrez les étapes de configuration pour créer un budget."],
    while_away: ["Vérifier les dépenses par catégorie", "Ouvrez la liste des transactions et vérifiez les catégories. Quand vous modifiez une catégorie, les rapports de dépenses se mettent à jour."],
    import_reminder: ["Comment importer un relevé", "Téléchargez un relevé auprès de votre banque, ouvrez Comptes et choisissez le compte dans lequel importer le relevé."],
    cta: "Ouvrir l’application",
    footer: "Cette adresse est inscrite pour recevoir ces e-mails. Vous pouvez vous désabonner avec le lien ci-dessous.",
  },
  de: {
    activation_first_account: ["So fangen Sie an", "Öffnen Sie „Konten“, um eine Bank zu verbinden oder ein Konto manuell hinzuzufügen."],
    activationImport: "Öffnen Sie „Konten“, um eine Bank zu verbinden, einen Kontoauszug zu importieren oder ein Konto manuell hinzuzufügen.",
    activation_last_reminder: ["Einen Kauf von Hand erfassen", "Um einen Kauf ohne Bankanbindung zu erfassen, öffnen Sie ein Konto und fügen Sie eine Transaktion von Hand hinzu."],
    first_data: ["So prüfen Sie Ihre Transaktionen", "Öffnen Sie ein Konto oder Portfolio und vergleichen Sie die Transaktionen mit Ihrem Kontoauszug. Achten Sie auf das Datum und auf fehlende Einträge."],
    goal_first_plan: ["Planen Sie Ihre Ausgaben", "Beginnen Sie mit einer Kategorie, die Sie oft verwenden. Öffnen Sie auf der Startseite „Einrichtung abschließen“, um ein Budget zu erstellen."],
    while_away: ["Ausgaben nach Kategorie prüfen", "Öffnen Sie die Liste der Transaktionen und prüfen Sie die Kategorien. Wenn Sie eine Kategorie ändern, werden Ihre Ausgabenberichte aktualisiert."],
    import_reminder: ["So importieren Sie einen Kontoauszug", "Laden Sie einen Kontoauszug bei Ihrer Bank herunter, öffnen Sie „Konten“ und wählen Sie das Konto für den Import aus."],
    cta: "App öffnen",
    footer: "Sie erhalten diese E-Mail, weil solche Tipps für diese Adresse eingeschaltet sind. Unten können Sie das ändern.",
  },
};

/** The heading (also the subject) and the tip (also the preheader) of one of these emails. */
export function lifecycleTipCopy({ campaign, importAvailable, language }: Pick<LifecycleTipEmailProps, "campaign" | "importAvailable" | "language">): [heading: string, tip: string] {
  const t = COPY[language];
  const [heading, tip] = t[campaign];
  return [heading, campaign === "activation_first_account" && importAvailable ? t.activationImport : tip];
}

export default function LifecycleTipEmail(props: LifecycleTipEmailProps) {
  const { campaign, language } = props;
  const t = COPY[language];
  const [heading, tip] = lifecycleTipCopy(props);
  const unsubscribeLabel = campaign === "import_reminder" ? IMPORTS[language].unsubscribe : TIPS[language].unsubscribe;
  return (
    <LifecycleNudgeLayout
      language={language}
      preview={tip}
      heading={heading}
      body={[tip, ...(props.replyEnabled ? [TIPS[language].reply] : [])]}
      ctaLabel={t.cta}
      ctaUrl={campaignUrl(props.ctaUrl, campaign)}
      footer={{ kind: "notification", reason: t.footer, settingsUrl: props.settingsUrl, unsubscribeLabel, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={props.brandName}
    />
  );
}
