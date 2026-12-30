import { Text } from "react-email";

import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { resolveBrandName } from "../components/Brand";
import { colon, frenchDay, INTL_LOCALE, toDate } from "../format";
import type {
  EmailDate,
  SecurityAlertDevice,
  SecurityAlertEmailProps,
  SecurityAlertEvent,
  TransactionalEmailLanguage,
} from "../types";

export type { SecurityAlertDevice, SecurityAlertEmailProps, SecurityAlertEvent } from "../types";

interface EventCopy {
  heading: string;
  intro: (brand: string) => string;
  preheader: string;
  subject: (brand: string) => string;
}

interface LanguageCopy {
  /** The mobile app, with and without its operating system. */
  app: string;
  appOn: (os: string) => string;
  /** A browser family the user agent named, and its operating system. */
  browserOn: (browser: string, os: string) => string;
  /** A browser the user agent did not name, on a known operating system. */
  someBrowserOn: (os: string) => string;
  cta: string;
  deviceLabel: string;
  events: Record<SecurityAlertEvent, EventCopy>;
  footer: (brand: string) => string;
  ifYou: string;
  notYou: string;
  reply: string;
  whenLabel: string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    events: {
      new_sign_in: {
        subject: (brand) => `New sign-in to your ${brand} account`,
        preheader: "From a device or browser your account hasn't been used on recently.",
        heading: "New sign-in to your account",
        intro: (brand) => `Your ${brand} account was just signed in to from a device or browser it hasn't been used on recently.`,
      },
      password_changed: {
        subject: (brand) => `Your ${brand} password was changed`,
        preheader: "If this wasn't you, reset your password now.",
        heading: "Your password was changed",
        intro: (brand) => `The password of your ${brand} account was just changed.`,
      },
      password_set: {
        subject: (brand) => `A password was added to your ${brand} account`,
        preheader: "Your account can now be signed in to with a password.",
        heading: "A password was added to your account",
        intro: (brand) => `Your ${brand} account now has a password, so it can also be signed in to with your email address and that password.`,
      },
      two_factor_enabled: {
        subject: (brand) => `Two-factor authentication is on for your ${brand} account`,
        preheader: "Signing in now also asks for a code.",
        heading: "Two-factor authentication is on",
        intro: (brand) => `Two-factor authentication was turned on for your ${brand} account. Signing in with your password now also asks for a code from your authenticator app.`,
      },
      two_factor_disabled: {
        subject: (brand) => `Two-factor authentication is off for your ${brand} account`,
        preheader: "Signing in no longer asks for a code.",
        heading: "Two-factor authentication is off",
        intro: (brand) => `Two-factor authentication was turned off for your ${brand} account. Signing in with your password no longer asks for a code.`,
      },
      passkey_added: {
        subject: (brand) => `A passkey was added to your ${brand} account`,
        preheader: "It can now be used to sign in.",
        heading: "A passkey was added to your account",
        intro: (brand) => `A new passkey was added to your ${brand} account. It can now be used to sign in.`,
      },
      passkey_removed: {
        subject: (brand) => `A passkey was removed from your ${brand} account`,
        preheader: "It can no longer be used to sign in.",
        heading: "A passkey was removed from your account",
        intro: (brand) => `A passkey was removed from your ${brand} account. It can no longer be used to sign in.`,
      },
    },
    whenLabel: "When",
    deviceLabel: "Device",
    browserOn: (browser, os) => `${browser} on ${os}`,
    someBrowserOn: (os) => `A browser on ${os}`,
    app: "The mobile app",
    appOn: (os) => `The mobile app on ${os}`,
    ifYou: "If this was you, there's nothing else to do.",
    notYou: "If it wasn't you, reset your password from the sign-in page straight away. Then open your security settings, sign out of the devices you don't recognise and check your two-factor authentication and passkeys.",
    reply: "Need help? Reply to this email.",
    cta: "Review security settings",
    footer: (brand) => `You're receiving this because of a change to how your ${brand} account is signed in to. Security emails are always sent.`,
  },
  pt: {
    events: {
      new_sign_in: {
        subject: (brand) => `Novo início de sessão na tua conta ${brand}`,
        preheader: "Num dispositivo ou navegador onde a tua conta não era usada recentemente.",
        heading: "Novo início de sessão na tua conta",
        intro: (brand) => `Acabou de ser iniciada sessão na tua conta ${brand} num dispositivo ou navegador onde não era usada recentemente.`,
      },
      password_changed: {
        subject: (brand) => `A palavra-passe da tua conta ${brand} foi alterada`,
        preheader: "Se não foste tu, repõe a palavra-passe já.",
        heading: "A tua palavra-passe foi alterada",
        intro: (brand) => `A palavra-passe da tua conta ${brand} acabou de ser alterada.`,
      },
      password_set: {
        subject: (brand) => `Foi adicionada uma palavra-passe à tua conta ${brand}`,
        preheader: "A tua conta passa a poder ser usada com uma palavra-passe.",
        heading: "Foi adicionada uma palavra-passe à tua conta",
        intro: (brand) => `A tua conta ${brand} tem agora uma palavra-passe, por isso também é possível iniciar sessão com o teu email e essa palavra-passe.`,
      },
      two_factor_enabled: {
        subject: (brand) => `A autenticação de dois fatores está ativada na tua conta ${brand}`,
        preheader: "Iniciar sessão passa a pedir também um código.",
        heading: "A autenticação de dois fatores está ativada",
        intro: (brand) => `A autenticação de dois fatores foi ativada na tua conta ${brand}. Iniciar sessão com a palavra-passe passa a pedir também um código da tua aplicação de autenticação.`,
      },
      two_factor_disabled: {
        subject: (brand) => `A autenticação de dois fatores está desativada na tua conta ${brand}`,
        preheader: "Iniciar sessão deixa de pedir um código.",
        heading: "A autenticação de dois fatores está desativada",
        intro: (brand) => `A autenticação de dois fatores foi desativada na tua conta ${brand}. Iniciar sessão com a palavra-passe deixa de pedir um código.`,
      },
      passkey_added: {
        subject: (brand) => `Foi adicionada uma chave de acesso à tua conta ${brand}`,
        preheader: "Passa a poder ser usada para iniciar sessão.",
        heading: "Foi adicionada uma chave de acesso à tua conta",
        intro: (brand) => `Foi adicionada uma nova chave de acesso à tua conta ${brand}. Passa a poder ser usada para iniciar sessão.`,
      },
      passkey_removed: {
        subject: (brand) => `Foi removida uma chave de acesso da tua conta ${brand}`,
        preheader: "Deixa de poder ser usada para iniciar sessão.",
        heading: "Foi removida uma chave de acesso da tua conta",
        intro: (brand) => `Foi removida uma chave de acesso da tua conta ${brand}. Deixa de poder ser usada para iniciar sessão.`,
      },
    },
    whenLabel: "Quando",
    deviceLabel: "Dispositivo",
    browserOn: (browser, os) => `${browser} no ${os}`,
    someBrowserOn: (os) => `Um navegador no ${os}`,
    app: "A app móvel",
    appOn: (os) => `A app móvel no ${os}`,
    ifYou: "Se foste tu, não tens de fazer mais nada.",
    notYou: "Se não foste tu, repõe já a tua palavra-passe na página de início de sessão. Depois abre as tuas definições de segurança, termina a sessão nos dispositivos que não reconheces e verifica a autenticação de dois fatores e as chaves de acesso.",
    reply: "Precisas de ajuda? Responde a este email.",
    cta: "Rever definições de segurança",
    footer: (brand) => `Recebes este email por causa de uma alteração à forma de iniciar sessão na tua conta ${brand}. Os emails de segurança são sempre enviados.`,
  },
  es: {
    events: {
      new_sign_in: {
        subject: (brand) => `Nuevo inicio de sesión en tu cuenta de ${brand}`,
        preheader: "Desde un dispositivo o navegador en el que tu cuenta no se usaba recientemente.",
        heading: "Nuevo inicio de sesión en tu cuenta",
        intro: (brand) => `Se acaba de iniciar sesión en tu cuenta de ${brand} desde un dispositivo o navegador en el que no se usaba recientemente.`,
      },
      password_changed: {
        subject: (brand) => `Se cambió la contraseña de tu cuenta de ${brand}`,
        preheader: "Si no fuiste tú, restablece la contraseña ya.",
        heading: "Se cambió tu contraseña",
        intro: (brand) => `La contraseña de tu cuenta de ${brand} se acaba de cambiar.`,
      },
      password_set: {
        subject: (brand) => `Se añadió una contraseña a tu cuenta de ${brand}`,
        preheader: "Ahora se puede iniciar sesión en tu cuenta con una contraseña.",
        heading: "Se añadió una contraseña a tu cuenta",
        intro: (brand) => `Tu cuenta de ${brand} ahora tiene una contraseña, así que también se puede iniciar sesión con tu email y esa contraseña.`,
      },
      two_factor_enabled: {
        subject: (brand) => `La autenticación en dos pasos está activada en tu cuenta de ${brand}`,
        preheader: "Ahora iniciar sesión también pide un código.",
        heading: "La autenticación en dos pasos está activada",
        intro: (brand) => `Se activó la autenticación en dos pasos en tu cuenta de ${brand}. Ahora, al iniciar sesión con tu contraseña, también se pide un código de tu app de autenticación.`,
      },
      two_factor_disabled: {
        subject: (brand) => `La autenticación en dos pasos está desactivada en tu cuenta de ${brand}`,
        preheader: "Iniciar sesión ya no pide un código.",
        heading: "La autenticación en dos pasos está desactivada",
        intro: (brand) => `Se desactivó la autenticación en dos pasos en tu cuenta de ${brand}. Al iniciar sesión con tu contraseña ya no se pide un código.`,
      },
      passkey_added: {
        subject: (brand) => `Se añadió una llave de acceso a tu cuenta de ${brand}`,
        preheader: "Ahora se puede usar para iniciar sesión.",
        heading: "Se añadió una llave de acceso a tu cuenta",
        intro: (brand) => `Se añadió una nueva llave de acceso a tu cuenta de ${brand}. Ahora se puede usar para iniciar sesión.`,
      },
      passkey_removed: {
        subject: (brand) => `Se eliminó una llave de acceso de tu cuenta de ${brand}`,
        preheader: "Ya no se puede usar para iniciar sesión.",
        heading: "Se eliminó una llave de acceso de tu cuenta",
        intro: (brand) => `Se eliminó una llave de acceso de tu cuenta de ${brand}. Ya no se puede usar para iniciar sesión.`,
      },
    },
    whenLabel: "Cuándo",
    deviceLabel: "Dispositivo",
    browserOn: (browser, os) => `${browser} en ${os}`,
    someBrowserOn: (os) => `Un navegador en ${os}`,
    app: "La app móvil",
    appOn: (os) => `La app móvil en ${os}`,
    ifYou: "Si fuiste tú, no tienes que hacer nada más.",
    notYou: "Si no fuiste tú, restablece tu contraseña desde la página de inicio de sesión cuanto antes. Después abre tu configuración de seguridad, cierra la sesión en los dispositivos que no reconozcas y revisa la autenticación en dos pasos y las llaves de acceso.",
    reply: "¿Necesitas ayuda? Responde a este correo.",
    cta: "Revisar la configuración de seguridad",
    footer: (brand) => `Recibes este correo por un cambio en la forma de iniciar sesión en tu cuenta de ${brand}. Los correos de seguridad se envían siempre.`,
  },
  it: {
    events: {
      new_sign_in: {
        subject: (brand) => `Nuovo accesso al tuo account ${brand}`,
        preheader: "Da un dispositivo o browser su cui il tuo account non veniva usato di recente.",
        heading: "Nuovo accesso al tuo account",
        intro: (brand) => `È appena stato effettuato l'accesso al tuo account ${brand} da un dispositivo o browser su cui non veniva usato di recente.`,
      },
      password_changed: {
        subject: (brand) => `La password del tuo account ${brand} è stata cambiata`,
        preheader: "Se non l'hai cambiata tu, reimposta subito la password.",
        heading: "La tua password è stata cambiata",
        intro: (brand) => `La password del tuo account ${brand} è appena stata cambiata.`,
      },
      password_set: {
        subject: (brand) => `È stata aggiunta una password al tuo account ${brand}`,
        preheader: "Ora puoi accedere al tuo account anche con una password.",
        heading: "È stata aggiunta una password al tuo account",
        intro: (brand) => `Il tuo account ${brand} ora ha una password, quindi puoi accedere anche con la tua email e quella password.`,
      },
      two_factor_enabled: {
        subject: (brand) => `L'autenticazione a due fattori è attiva sul tuo account ${brand}`,
        preheader: "Per accedere ora serve anche un codice.",
        heading: "L'autenticazione a due fattori è attiva",
        intro: (brand) => `L'autenticazione a due fattori è stata attivata sul tuo account ${brand}. Per accedere con la password ora serve anche un codice della tua app di autenticazione.`,
      },
      two_factor_disabled: {
        subject: (brand) => `L'autenticazione a due fattori è disattivata sul tuo account ${brand}`,
        preheader: "Per accedere non serve più un codice.",
        heading: "L'autenticazione a due fattori è disattivata",
        intro: (brand) => `L'autenticazione a due fattori è stata disattivata sul tuo account ${brand}. Per accedere con la password non serve più un codice.`,
      },
      passkey_added: {
        subject: (brand) => `È stata aggiunta una passkey al tuo account ${brand}`,
        preheader: "Ora si può usare per accedere.",
        heading: "È stata aggiunta una passkey al tuo account",
        intro: (brand) => `Una nuova passkey è stata aggiunta al tuo account ${brand}. Ora si può usare per accedere.`,
      },
      passkey_removed: {
        subject: (brand) => `È stata rimossa una passkey dal tuo account ${brand}`,
        preheader: "Non si può più usare per accedere.",
        heading: "È stata rimossa una passkey dal tuo account",
        intro: (brand) => `Una passkey è stata rimossa dal tuo account ${brand}. Non si può più usare per accedere.`,
      },
    },
    whenLabel: "Quando",
    deviceLabel: "Dispositivo",
    browserOn: (browser, os) => `${browser} su ${os}`,
    someBrowserOn: (os) => `Un browser su ${os}`,
    app: "L'app mobile",
    appOn: (os) => `L'app mobile su ${os}`,
    ifYou: "Se l'hai fatto tu, non devi fare nient'altro.",
    notYou: "Se non l'hai fatto tu, reimposta subito la password dalla pagina di accesso. Poi apri le impostazioni di sicurezza, esci dai dispositivi che non riconosci e controlla l'autenticazione a due fattori e le passkey.",
    reply: "Serve aiuto? Rispondi a questa email.",
    cta: "Controlla le impostazioni di sicurezza",
    footer: (brand) => `Ricevi questa email per una modifica al modo in cui si accede al tuo account ${brand}. Le email di sicurezza vengono sempre inviate.`,
  },
  fr: {
    events: {
      new_sign_in: {
        subject: (brand) => `Nouvelle connexion à votre compte ${brand}`,
        preheader: "Depuis un appareil ou un navigateur qui n’a pas été utilisé récemment avec votre compte.",
        heading: "Nouvelle connexion à votre compte",
        intro: (brand) => `Une connexion à votre compte ${brand} vient d’avoir lieu depuis un appareil ou un navigateur qui n’avait pas été utilisé récemment pour y accéder.`,
      },
      password_changed: {
        subject: (brand) => `Le mot de passe de votre compte ${brand} a été modifié`,
        preheader: "Si ce n’était pas vous, réinitialisez votre mot de passe tout de suite.",
        heading: "Votre mot de passe a été modifié",
        intro: (brand) => `Le mot de passe de votre compte ${brand} vient d’être modifié.`,
      },
      password_set: {
        subject: (brand) => `Un mot de passe a été ajouté à votre compte ${brand}`,
        preheader: "Votre compte accepte désormais la connexion par mot de passe.",
        heading: "Un mot de passe a été ajouté à votre compte",
        intro: (brand) => `Votre compte ${brand} a désormais un mot de passe : il est donc aussi possible de s’y connecter avec votre adresse e-mail et ce mot de passe.`,
      },
      two_factor_enabled: {
        subject: (brand) => `Activation de l’authentification à deux facteurs sur votre compte ${brand}`,
        preheader: "La connexion demande désormais aussi un code.",
        heading: "L’authentification à deux facteurs est activée",
        intro: (brand) => `L’authentification à deux facteurs a été activée sur votre compte ${brand}. La connexion par mot de passe demande désormais aussi un code de votre application d’authentification.`,
      },
      two_factor_disabled: {
        subject: (brand) => `Désactivation de l’authentification à deux facteurs sur votre compte ${brand}`,
        preheader: "La connexion ne demande plus de code.",
        heading: "L’authentification à deux facteurs est désactivée",
        intro: (brand) => `L’authentification à deux facteurs a été désactivée sur votre compte ${brand}. La connexion par mot de passe ne demande plus de code.`,
      },
      passkey_added: {
        subject: (brand) => `Une clé d’accès a été ajoutée à votre compte ${brand}`,
        preheader: "Elle permet désormais de se connecter.",
        heading: "Une clé d’accès a été ajoutée à votre compte",
        intro: (brand) => `Une nouvelle clé d’accès (passkey) a été ajoutée à votre compte ${brand}. Elle permet désormais de s’y connecter.`,
      },
      passkey_removed: {
        subject: (brand) => `Une clé d’accès a été supprimée de votre compte ${brand}`,
        preheader: "Elle ne permet plus de se connecter.",
        heading: "Une clé d’accès a été supprimée de votre compte",
        intro: (brand) => `Une clé d’accès (passkey) a été supprimée de votre compte ${brand}. Elle ne permet plus de s’y connecter.`,
      },
    },
    whenLabel: "Date",
    deviceLabel: "Appareil",
    browserOn: (browser, os) => `${browser} sur ${os}`,
    someBrowserOn: (os) => `Un navigateur sur ${os}`,
    app: "L’application mobile",
    appOn: (os) => `L’application mobile sur ${os}`,
    ifYou: "Si c’était vous, vous n’avez rien d’autre à faire.",
    notYou: "Si ce n’était pas vous, réinitialisez tout de suite votre mot de passe depuis la page de connexion. Ouvrez ensuite vos réglages de sécurité, déconnectez les appareils que vous ne reconnaissez pas et vérifiez votre authentification à deux facteurs et vos clés d’accès (passkeys).",
    reply: "Besoin d’aide ? Répondez à cet e-mail.",
    cta: "Vérifier les réglages de sécurité",
    footer: (brand) => `Vous recevez cet e-mail car il concerne la sécurité de votre compte ${brand}. Les e-mails de sécurité sont toujours envoyés.`,
  },
  de: {
    events: {
      new_sign_in: {
        subject: (brand) => `Neue Anmeldung bei Ihrem ${brand}-Konto`,
        preheader: "Das Gerät oder der Browser wurde zuletzt nicht für Ihr Konto verwendet.",
        heading: "Neue Anmeldung bei Ihrem Konto",
        intro: (brand) => `Bei Ihrem ${brand}-Konto gab es gerade eine neue Anmeldung. Das Gerät oder der Browser wurde zuletzt nicht für Ihr Konto verwendet.`,
      },
      password_changed: {
        subject: (brand) => `Ihr ${brand}-Passwort wurde geändert`,
        preheader: "Falls Sie das nicht waren, setzen Sie Ihr Passwort jetzt zurück.",
        heading: "Ihr Passwort wurde geändert",
        intro: (brand) => `Das Passwort Ihres ${brand}-Kontos wurde gerade geändert.`,
      },
      password_set: {
        subject: (brand) => `Ihrem ${brand}-Konto wurde ein Passwort hinzugefügt`,
        preheader: "Die Anmeldung ist jetzt auch mit einem Passwort möglich.",
        heading: "Ihrem Konto wurde ein Passwort hinzugefügt",
        intro: (brand) => `Ihr ${brand}-Konto hat jetzt ein Passwort. Die Anmeldung ist damit auch mit Ihrer E-Mail-Adresse und diesem Passwort möglich.`,
      },
      two_factor_enabled: {
        subject: (brand) => `Zwei-Faktor-Authentifizierung für Ihr ${brand}-Konto eingeschaltet`,
        preheader: "Bei der Anmeldung wird jetzt auch ein Code abgefragt.",
        heading: "Die Zwei-Faktor-Authentifizierung ist eingeschaltet",
        intro: (brand) => `Die Zwei-Faktor-Authentifizierung wurde für Ihr ${brand}-Konto eingeschaltet. Bei der Anmeldung mit Passwort wird jetzt auch ein Code aus Ihrer Authentifizierungs-App abgefragt.`,
      },
      two_factor_disabled: {
        subject: (brand) => `Zwei-Faktor-Authentifizierung für Ihr ${brand}-Konto ausgeschaltet`,
        preheader: "Bei der Anmeldung wird kein Code mehr abgefragt.",
        heading: "Die Zwei-Faktor-Authentifizierung ist ausgeschaltet",
        intro: (brand) => `Die Zwei-Faktor-Authentifizierung wurde für Ihr ${brand}-Konto ausgeschaltet. Bei der Anmeldung mit Passwort wird kein Code mehr abgefragt.`,
      },
      passkey_added: {
        subject: (brand) => `Ihrem ${brand}-Konto wurde ein Passkey hinzugefügt`,
        preheader: "Die Anmeldung ist jetzt auch damit möglich.",
        heading: "Ihrem Konto wurde ein Passkey hinzugefügt",
        intro: (brand) => `Ihrem ${brand}-Konto wurde ein neuer Passkey hinzugefügt. Die Anmeldung ist jetzt auch damit möglich.`,
      },
      passkey_removed: {
        subject: (brand) => `Ein Passkey wurde aus Ihrem ${brand}-Konto entfernt`,
        preheader: "Die Anmeldung ist damit nicht mehr möglich.",
        heading: "Ein Passkey wurde aus Ihrem Konto entfernt",
        intro: (brand) => `Ein Passkey wurde aus Ihrem ${brand}-Konto entfernt. Die Anmeldung ist damit nicht mehr möglich.`,
      },
    },
    whenLabel: "Zeitpunkt",
    deviceLabel: "Gerät",
    browserOn: (browser, os) => `${browser} auf ${os}`,
    someBrowserOn: (os) => `Ein Browser auf ${os}`,
    app: "Die mobile App",
    appOn: (os) => `Die mobile App auf ${os}`,
    ifYou: "Falls Sie das waren, müssen Sie nichts weiter tun.",
    notYou: "Falls Sie es nicht waren, setzen Sie Ihr Passwort sofort auf der Anmeldeseite zurück. Öffnen Sie danach Ihre Sicherheitseinstellungen, melden Sie die Geräte ab, die Sie nicht kennen, und prüfen Sie Ihre Zwei-Faktor-Authentifizierung und Ihre Passkeys.",
    reply: "Brauchen Sie Hilfe? Antworten Sie auf diese E-Mail.",
    cta: "Sicherheitseinstellungen prüfen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil sie die Sicherheit Ihres ${brand}-Kontos betrifft. Sicherheits-E-Mails werden immer gesendet.`,
  },
};

/** "30 November 2026 at 14:05 UTC": to the minute, in UTC, since the account has no time zone. */
export function formatSecurityAlertTime(value: EmailDate, language: TransactionalEmailLanguage): string {
  const formatted = new Intl.DateTimeFormat(INTL_LOCALE[language], { dateStyle: "long", timeStyle: "short", timeZone: "UTC" })
    .format(toDate(value, "occurredAt"));
  return `${language === "fr" ? frenchDay(formatted) : formatted} UTC`;
}

/** "Chrome on macOS", "The mobile app on iOS"; undefined when the device says nothing. */
export function describeSecurityAlertDevice(device: SecurityAlertDevice | undefined, language: TransactionalEmailLanguage): string | undefined {
  if (!device) return undefined;
  const t = COPY[language];
  if (device.kind === "app") return device.os ? t.appOn(device.os) : t.app;
  if (device.browser) return device.os ? t.browserOn(device.browser, device.os) : device.browser;
  return device.os ? t.someBrowserOn(device.os) : undefined;
}

export const getSecurityAlertSubject = (props: Pick<SecurityAlertEmailProps, "brandName" | "event" | "language">) =>
  COPY[props.language].events[props.event].subject(resolveBrandName(props.brandName));
export const getSecurityAlertPreheader = (props: Pick<SecurityAlertEmailProps, "event" | "language">) =>
  COPY[props.language].events[props.event].preheader;

const DETAIL = "m-0 font-sans text-[14px] leading-[22px] text-[#374151]";
const PARAGRAPH = "m-0 mt-[12px] font-sans text-[14px] leading-[22px] text-[#4b5563]";

/**
 * A change to how the account is signed in to: a new sign-in from a device or browser it has not
 * been used on recently, a password changed or added, two-factor authentication turned on or off,
 * a passkey added or removed. Account mail: always sent, so no unsubscribe. It names when, to the
 * minute, and the device as coarsely as the browser family and system; never an address, a code
 * or anything secret. The button opens the security settings; help by reply only when the server
 * reads replies (`replyEnabled`).
 */
export default function SecurityAlertEmail(props: SecurityAlertEmailProps) {
  const t = COPY[props.language];
  const event = t.events[props.event];
  const brand = resolveBrandName(props.brandName);
  const device = describeSecurityAlertDevice(props.device, props.language);

  return (
    <TransactionalEmailLayout
      language={props.language}
      preview={event.preheader}
      firstName={props.firstName}
      heading={event.heading}
      intro={event.intro(brand)}
      ctaLabel={t.cta}
      ctaUrl={props.securityUrl}
      footer={{ kind: "account", reason: t.footer(brand), settingsUrl: props.securityUrl }}
      brandName={brand}
    >
      <Text className={DETAIL}>
        <strong>{t.whenLabel}{colon(props.language)}</strong> {formatSecurityAlertTime(props.occurredAt, props.language)}
      </Text>
      {device ? (
        <Text className={DETAIL}>
          <strong>{t.deviceLabel}{colon(props.language)}</strong> {device}
        </Text>
      ) : null}
      <Text className={PARAGRAPH}>{t.ifYou}</Text>
      <Text className={PARAGRAPH}>{t.notYou}</Text>
      {props.replyEnabled ? <Text className={PARAGRAPH}>{t.reply}</Text> : null}
    </TransactionalEmailLayout>
  );
}
