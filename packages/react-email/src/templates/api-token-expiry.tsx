import { Text } from "react-email";

import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { resolveBrandName } from "../components/Brand";
import { formatLongDate } from "../format";
import type { ApiTokenExpiryEmailProps, TransactionalEmailLanguage } from "../types";

export type { ApiTokenExpiryEmailProps } from "../types";

interface LanguageCopy {
  cta: string;
  footer: (brand: string) => string;
  heading: string;
  intro: (token: string, brand: string, date: string) => string;
  preheader: (date: string) => string;
  replace: string;
  revoke: string;
  subject: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: (brand) => `Your ${brand} API token expires soon`,
    preheader: (date) => `It stops working on ${date}.`,
    heading: "Your API token expires soon",
    intro: (token, brand, date) => `The API token "${token}" you created in ${brand} expires on ${date}.`,
    replace: "If a script, spreadsheet or dashboard uses it, create a replacement in Settings → API tokens before then. The old token stops working on its expiry date.",
    revoke: "If you no longer need it, you can revoke it now in the same place.",
    cta: "Open API tokens",
    footer: (brand) => `You're receiving this because an API token on your ${brand} account is about to expire.`,
  },
  pt: {
    subject: (brand) => `O teu token de API do ${brand} expira em breve`,
    preheader: (date) => `Deixa de funcionar a ${date}.`,
    heading: "O teu token de API expira em breve",
    intro: (token, brand, date) => `O token de API "${token}" que criaste no ${brand} expira a ${date}.`,
    replace: "Se um script, folha de cálculo ou dashboard o utiliza, cria um substituto em Definições → Tokens de API antes dessa data. O token antigo deixa de funcionar no dia em que expira.",
    revoke: "Se já não precisas dele, podes revogá-lo agora no mesmo sítio.",
    cta: "Abrir tokens de API",
    footer: (brand) => `Recebes este email porque um token de API da tua conta ${brand} está prestes a expirar.`,
  },
  es: {
    subject: (brand) => `Tu token de API de ${brand} caduca pronto`,
    preheader: (date) => `Deja de funcionar el ${date}.`,
    heading: "Tu token de API caduca pronto",
    intro: (token, brand, date) => `El token de API "${token}" que creaste en ${brand} caduca el ${date}.`,
    replace: "Si un script, una hoja de cálculo o un panel lo usa, crea uno nuevo en Configuración → Tokens de API antes de esa fecha. El token antiguo deja de funcionar el día que caduca.",
    revoke: "Si ya no lo necesitas, puedes revocarlo ahora en el mismo sitio.",
    cta: "Abrir los tokens de API",
    footer: (brand) => `Recibes este correo porque un token de API de tu cuenta de ${brand} está a punto de caducar.`,
  },
  it: {
    subject: (brand) => `Il tuo token API di ${brand} scade a breve`,
    preheader: (date) => `Smette di funzionare il ${date}.`,
    heading: "Il tuo token API scade a breve",
    intro: (token, brand, date) => `Il token API "${token}" che hai creato in ${brand} scade il ${date}.`,
    replace: "Se lo usa uno script, un foglio di calcolo o una dashboard, creane uno nuovo in Impostazioni → Token API prima di quella data. Il vecchio token smette di funzionare il giorno in cui scade.",
    revoke: "Se non ti serve più, puoi revocarlo subito nello stesso punto.",
    cta: "Apri i token API",
    footer: (brand) => `Ricevi questa email perché un token API del tuo account ${brand} sta per scadere.`,
  },
  fr: {
    subject: (brand) => `Votre jeton d’API ${brand} expire bientôt`,
    preheader: (date) => `Il cessera de fonctionner le ${date}.`,
    heading: "Votre jeton d’API expire bientôt",
    intro: (token, brand, date) => `Le jeton d’API « ${token} » que vous avez créé dans ${brand} expire le ${date}.`,
    replace: "Si un script, un tableur ou un tableau de bord l’utilise, créez-en un nouveau d’ici là dans Réglages → Jetons d’API. L’ancien jeton cesse de fonctionner à sa date d’expiration.",
    revoke: "Si vous n’en avez plus besoin, vous pouvez le révoquer dès maintenant au même endroit.",
    cta: "Ouvrir les jetons d’API",
    footer: (brand) => `Vous recevez cet e-mail car un jeton d’API de votre compte ${brand} va bientôt expirer.`,
  },
  de: {
    subject: (brand) => `Ihr ${brand}-API-Token läuft bald ab`,
    preheader: (date) => `Ab dem ${date} funktioniert es nicht mehr.`,
    heading: "Ihr API-Token läuft bald ab",
    intro: (token, brand, date) => `Das API-Token „${token}“, das Sie in ${brand} erstellt haben, läuft am ${date} ab.`,
    replace: "Falls ein Skript, eine Tabelle oder ein Dashboard es verwendet, erstellen Sie vorher unter Einstellungen → API-Tokens ein neues. Das alte Token funktioniert ab dem Ablaufdatum nicht mehr.",
    revoke: "Wenn Sie es nicht mehr brauchen, können Sie es dort jetzt schon widerrufen.",
    cta: "API-Tokens öffnen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil ein API-Token Ihres ${brand}-Kontos bald abläuft.`,
  },
};

export const getApiTokenExpirySubject = (props: Pick<ApiTokenExpiryEmailProps, "brandName" | "language">) =>
  COPY[props.language].subject(resolveBrandName(props.brandName));
export const getApiTokenExpiryPreheader = (props: Pick<ApiTokenExpiryEmailProps, "expiresAt" | "language">) =>
  COPY[props.language].preheader(formatLongDate(props.expiresAt, props.language));

/**
 * A personal API token expires in a week. Account mail: sent whatever the person's email
 * preferences, so no unsubscribe; the button opens Settings > API tokens.
 */
export default function ApiTokenExpiryEmail(props: ApiTokenExpiryEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);
  const expiresOn = formatLongDate(props.expiresAt, props.language);

  return (
    <TransactionalEmailLayout
      language={props.language}
      preview={t.preheader(expiresOn)}
      firstName={props.firstName}
      heading={t.heading}
      intro={t.intro(props.tokenName, brand, expiresOn)}
      ctaLabel={t.cta}
      ctaUrl={props.settingsUrl}
      footer={{ kind: "account", reason: t.footer(brand), settingsUrl: props.settingsUrl }}
      brandName={brand}
    >
      <Text className="m-0 font-sans text-[14px] leading-[22px] text-[#4b5563]">{t.replace}</Text>
      <Text className="m-0 mt-[12px] font-sans text-[14px] leading-[22px] text-[#4b5563]">{t.revoke}</Text>
    </TransactionalEmailLayout>
  );
}
