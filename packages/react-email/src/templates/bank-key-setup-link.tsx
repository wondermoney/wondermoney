import { Text } from "react-email";

import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { resolveBrandName } from "../components/Brand";
import type { BankKeySetupLinkEmailProps, TransactionalEmailLanguage } from "../types";

export type { BankKeySetupLinkEmailProps } from "../types";

interface LanguageCopy {
  cta: string;
  either: string;
  footer: (brand: string) => string;
  heading: string;
  ignore: string;
  intro: (brand: string) => string;
  preheader: string;
  subject: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    subject: "Your link to continue the bank setup",
    preheader: "It opens the setup at the step you were on.",
    heading: "Continue the bank setup",
    intro: (brand) => `Here's the link you asked for in the ${brand} app. It opens the bank setup in your browser, at the step you were on.`,
    either: "You can also carry on in the app, if that suits you better.",
    ignore: "If you aren't signed in there, you sign in first. If you didn't ask for this link, you can ignore this email.",
    cta: "Continue the setup",
    footer: (brand) => `You're receiving this because you asked for this link in your ${brand} account.`,
  },
  pt: {
    subject: "A tua ligação para continuares a configuração do banco",
    preheader: "Abre a configuração no passo em que estavas.",
    heading: "Continua a configuração do banco",
    intro: (brand) => `Aqui está a ligação que pediste na aplicação ${brand}. Abre a configuração do banco no navegador, no passo em que estavas.`,
    either: "Também podes continuar na aplicação, se te der mais jeito.",
    ignore: "Se não tiveres sessão iniciada no navegador, inicia sessão primeiro. Se não pediste esta ligação, podes ignorar este email.",
    cta: "Continuar a configuração",
    footer: (brand) => `Recebes este email porque pediste esta ligação na tua conta ${brand}.`,
  },
  es: {
    subject: "Tu enlace para continuar la configuración del banco",
    preheader: "Abre la configuración en el paso en el que estabas.",
    heading: "Continúa la configuración del banco",
    intro: (brand) => `Aquí tienes el enlace que pediste en la app de ${brand}. Abre la configuración del banco en tu navegador, en el paso en el que estabas.`,
    either: "También puedes seguir en la app, si te resulta más cómodo.",
    ignore: "Si no has iniciado sesión en el navegador, hazlo primero. Si no pediste este enlace, puedes ignorar este correo.",
    cta: "Continuar la configuración",
    footer: (brand) => `Recibes este correo porque pediste este enlace en tu cuenta de ${brand}.`,
  },
  it: {
    subject: "Il tuo link per continuare la configurazione della banca",
    preheader: "Apre la configurazione al passaggio in cui eri.",
    heading: "Continua la configurazione della banca",
    intro: (brand) => `Ecco il link che hai chiesto nell'app ${brand}. Apre la configurazione della banca nel browser, al passaggio in cui eri.`,
    either: "Puoi continuare anche nell'app, se ti è più comodo.",
    ignore: "Se non hai già effettuato l'accesso nel browser, accedi prima. Se non hai chiesto questo link, puoi ignorare questa email.",
    cta: "Continua la configurazione",
    footer: (brand) => `Ricevi questa email perché hai chiesto questo link nel tuo account ${brand}.`,
  },
  fr: {
    subject: "Votre lien pour reprendre la connexion de votre banque",
    preheader: "Il ouvre la configuration à l’étape où vous étiez.",
    heading: "Reprenez la connexion de votre banque",
    intro: (brand) => `Voici le lien que vous avez demandé dans l’application ${brand}. Il ouvre la configuration dans votre navigateur, à l’étape où vous étiez.`,
    either: "Vous pouvez aussi continuer dans l’application, si vous préférez.",
    ignore: "Si vous n’avez pas de session ouverte dans votre navigateur, vous devrez d’abord vous connecter. Si vous n’avez pas demandé ce lien, ignorez cet e-mail.",
    cta: "Continuer la configuration",
    footer: (brand) => `Vous recevez cet e-mail car vous avez demandé ce lien dans votre compte ${brand}.`,
  },
  de: {
    subject: "Ihr Link zur Einrichtung der Bankanbindung",
    preheader: "Damit machen Sie dort weiter, wo Sie aufgehört haben.",
    heading: "Bankanbindung weiter einrichten",
    intro: (brand) => `Hier ist der Link, den Sie in der ${brand}-App angefordert haben. Er öffnet die Einrichtung in Ihrem Browser an der Stelle, an der Sie aufgehört haben.`,
    either: "Wenn es Ihnen lieber ist, können Sie auch in der App weitermachen.",
    ignore: "Falls Sie im Browser nicht angemeldet sind, melden Sie sich dort zuerst an. Falls Sie diesen Link nicht angefordert haben, können Sie diese E-Mail ignorieren.",
    cta: "Einrichtung fortsetzen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil Sie diesen Link in Ihrem ${brand}-Konto angefordert haben.`,
  },
};

export const getBankKeySetupLinkSubject = (props: Pick<BankKeySetupLinkEmailProps, "language">) => COPY[props.language].subject;
export const getBankKeySetupLinkPreheader = (props: Pick<BankKeySetupLinkEmailProps, "language">) => COPY[props.language].preheader;

/**
 * The link to the web's Enable Banking key setup, asked for in the mobile app. Account mail: the
 * person asked for it, so no unsubscribe and no campaign on its link. The copy never says a computer
 * is needed: the setup in the app stays as good a way on.
 */
export default function BankKeySetupLinkEmail(props: BankKeySetupLinkEmailProps) {
  const t = COPY[props.language];
  const brand = resolveBrandName(props.brandName);

  return (
    <TransactionalEmailLayout
      language={props.language}
      preview={t.preheader}
      firstName={props.firstName}
      heading={t.heading}
      intro={t.intro(brand)}
      ctaLabel={t.cta}
      ctaUrl={props.setupUrl}
      footer={{ kind: "account", reason: t.footer(brand), settingsUrl: props.settingsUrl }}
      brandName={brand}
    >
      <Text className="m-0 font-sans text-[14px] leading-[22px] text-[#4b5563]">{t.either}</Text>
      <Text className="m-0 mt-[12px] font-sans text-[14px] leading-[22px] text-[#4b5563]">{t.ignore}</Text>
    </TransactionalEmailLayout>
  );
}
