import { Link, Text } from "react-email";

import { TransactionalEmailLayout } from "../../emails/components/TransactionalEmail";
import { campaignUrl } from "../campaign-url";
import { resolveBrandName } from "../components/Brand";
import type { BankSyncAlertEmailProps, BankSyncAlertKind, TransactionalEmailLanguage } from "../types";

export type { BankSyncAlertAction, BankSyncAlertEmailProps, BankSyncAlertKind, BankSyncAlertReason } from "../types";

interface KindCopy {
  subject: (bank: string, brand: string, date: string) => string;
  preheader: (bank: string, date: string) => string;
  heading: string;
  intro: (bank: string, brand: string, date: string) => string;
}

interface LanguageCopy {
  kinds: Record<BankSyncAlertKind, KindCopy>;
  /** `sync_failing` when the bank data provider refuses the application: fixed there, not by reconnecting. */
  syncFailingAtProvider: KindCopy;
  /** `sync_failing` when the bank itself kept failing or timing out: usually the bank's, and a reconnect only may help. */
  syncFailingBankNotResponding: KindCopy;
  cta: string;
  ctaAtProvider: string;
  /** Under the button of a fix at the provider: a new key serves only new links, so each bank is reconnected. */
  reconnectAtProvider: { lead: string; link: string };
  unsubscribe: string;
  footer: (brand: string) => string;
}

export const COPY: Record<TransactionalEmailLanguage, LanguageCopy> = {
  en: {
    kinds: {
      access_ended: {
        subject: (bank, brand) => `${brand} can no longer read ${bank}`,
        preheader: (_bank, date) => `Its permission ended on ${date}. Reconnect to keep your accounts up to date.`,
        heading: "Time to reconnect your bank",
        intro: (bank, brand, date) =>
          `${brand}'s permission to read your ${bank} accounts ended on ${date}, so new transactions and balances no longer arrive. Reconnect to keep them up to date. Your accounts and history stay as they are.`,
      },
      consent_expiring_7d: {
        subject: (bank, _brand, date) => `Your ${bank} connection ends on ${date}`,
        preheader: (bank, date) => `Reconnect ${bank} before ${date} to keep it syncing.`,
        heading: "Time to renew your bank connection",
        intro: (bank, brand, date) =>
          `${brand} can read ${bank} until ${date}. After that, new transactions and balances stop syncing. Reconnecting takes a minute and keeps your accounts and history.`,
      },
      consent_expiring_1d: {
        subject: (bank) => `Your ${bank} connection ends within a day`,
        preheader: (bank, date) => `Access to ${bank} ends on ${date}. Reconnect now to keep it syncing.`,
        heading: "Your bank connection ends soon",
        intro: (bank, _brand, date) =>
          `Access to ${bank} ends on ${date}. Reconnect now so new transactions and balances keep syncing. Your accounts and history stay as they are.`,
      },
      consent_revoked: {
        subject: (bank, brand) => `${bank} has stopped sharing data with ${brand}`,
        preheader: (bank) => `${bank} ended the connection early. Reconnect to resume syncing.`,
        heading: "Your bank ended the connection",
        intro: (bank, brand) =>
          `${bank} ended ${brand}'s access before it was due to expire, so your accounts there are no longer updating. Reconnect to resume syncing. Your accounts and history stay as they are.`,
      },
      sync_failing: {
        subject: (bank) => `We can't update ${bank}`,
        preheader: (bank, date) => `${bank} hasn't synced since ${date}. Reconnecting usually fixes it.`,
        heading: "Your bank isn't syncing",
        intro: (bank, _brand, date) =>
          `We haven't been able to update your ${bank} accounts since ${date}. Reconnecting the bank usually fixes it. If it keeps failing, check your Enable Banking key in settings.`,
      },
    },
    syncFailingAtProvider: {
      subject: (bank) => `We can't update ${bank}: your Enable Banking application isn't active`,
      preheader: (bank, date) => `${bank} hasn't synced since ${date}. Your Enable Banking application is no longer active.`,
      heading: "Your Enable Banking application isn't active",
      intro: (bank, _brand, date) =>
        `We haven't been able to update your ${bank} accounts since ${date}, because Enable Banking says your application is no longer active. Reconnecting the bank alone won't fix this. Reactivate the application in Enable Banking's Control Panel. Or register a new one, add its key under Settings → Bank Provider, then reconnect each bank.`,
    },
    syncFailingBankNotResponding: {
      subject: (bank) => `${bank} isn't responding`,
      preheader: (bank, date) => `${bank} hasn't responded since ${date}. If it keeps failing, reconnecting may help.`,
      heading: "Your bank isn't responding",
      intro: (bank, _brand, date) =>
        `We haven't been able to update your ${bank} accounts since ${date}, because the bank isn't responding. This is usually on the bank's side and passes on its own, and we keep trying. If it keeps failing, reconnecting the bank may help.`,
    },
    cta: "Reconnect your bank",
    ctaAtProvider: "Open bank provider settings",
    reconnectAtProvider: { lead: "Added a new key?", link: "Reconnect your banks" },
    unsubscribe: "Unsubscribe from bank connection alerts",
    footer: (brand) => `You're receiving this because a bank is connected to your ${brand} account.`,
  },
  pt: {
    kinds: {
      access_ended: {
        subject: (bank, brand) => `O ${brand} já não consegue ler o ${bank}`,
        preheader: (_bank, date) => `A autorização terminou a ${date}. Volta a ligar para manteres as contas atualizadas.`,
        heading: "Está na hora de voltar a ligar o teu banco",
        intro: (bank, brand, date) =>
          `A autorização do ${brand} para ler as tuas contas do ${bank} terminou a ${date}, por isso já não chegam novas transações nem saldos. Volta a ligar para as manteres atualizadas. As tuas contas e o histórico ficam como estão.`,
      },
      consent_expiring_7d: {
        subject: (bank, _brand, date) => `A ligação ao ${bank} termina a ${date}`,
        preheader: (bank, date) => `Volta a ligar o ${bank} antes de ${date} para que continue a sincronizar.`,
        heading: "Está na hora de renovar a ligação ao banco",
        intro: (bank, brand, date) =>
          `O ${brand} pode ler o ${bank} até ${date}. Depois disso, as novas transações e saldos deixam de sincronizar. Voltar a ligar demora um minuto e mantém as tuas contas e o histórico.`,
      },
      consent_expiring_1d: {
        subject: (bank) => `A ligação ao ${bank} termina em menos de um dia`,
        preheader: (bank, date) => `O acesso ao ${bank} termina a ${date}. Volta a ligar agora para que continue a sincronizar.`,
        heading: "A ligação ao teu banco termina em breve",
        intro: (bank, _brand, date) =>
          `O acesso ao ${bank} termina a ${date}. Volta a ligar agora para que as novas transações e saldos continuem a sincronizar. As tuas contas e o histórico ficam como estão.`,
      },
      consent_revoked: {
        subject: (bank, brand) => `O ${bank} deixou de partilhar dados com o ${brand}`,
        preheader: (bank) => `O ${bank} terminou a ligação mais cedo. Volta a ligar para retomar a sincronização.`,
        heading: "O teu banco terminou a ligação",
        intro: (bank, brand) =>
          `O ${bank} terminou o acesso do ${brand} antes do prazo, por isso as tuas contas nesse banco deixaram de atualizar. Volta a ligar para retomar a sincronização. As tuas contas e o histórico ficam como estão.`,
      },
      sync_failing: {
        subject: (bank) => `Não conseguimos atualizar o ${bank}`,
        preheader: (bank, date) => `O ${bank} não sincroniza desde ${date}. Voltar a ligar costuma resolver.`,
        heading: "O teu banco não está a sincronizar",
        intro: (bank, _brand, date) =>
          `Não conseguimos atualizar as tuas contas do ${bank} desde ${date}. Voltar a ligar o banco costuma resolver. Se continuar a falhar, verifica a tua chave do Enable Banking nas definições.`,
      },
    },
    syncFailingAtProvider: {
      subject: (bank) => `Não conseguimos atualizar o ${bank}: a tua aplicação da Enable Banking não está ativa`,
      preheader: (bank, date) => `O ${bank} não sincroniza desde ${date}. A tua aplicação da Enable Banking deixou de estar ativa.`,
      heading: "A tua aplicação da Enable Banking não está ativa",
      intro: (bank, _brand, date) =>
        `Não conseguimos atualizar as tuas contas do ${bank} desde ${date}, porque a Enable Banking diz que a tua aplicação deixou de estar ativa. Voltar a ligar o banco, só por si, não resolve. Reativa a aplicação no Painel de Controlo da Enable Banking. Ou regista uma nova, adiciona a chave dela em Definições → Fornecedor bancário e volta a ligar cada banco.`,
    },
    syncFailingBankNotResponding: {
      subject: (bank) => `O ${bank} não está a responder`,
      preheader: (bank, date) => `O ${bank} não responde desde ${date}. Se continuar a falhar, voltar a ligar o banco pode ajudar.`,
      heading: "O teu banco não está a responder",
      intro: (bank, _brand, date) =>
        `Não conseguimos atualizar as tuas contas do ${bank} desde ${date}, porque o banco não está a responder. Normalmente o problema é do banco e passa sozinho, e continuamos a tentar. Se continuar a falhar, voltar a ligar o banco pode ajudar.`,
    },
    cta: "Voltar a ligar o banco",
    ctaAtProvider: "Abrir as definições do fornecedor bancário",
    reconnectAtProvider: { lead: "Adicionaste uma nova chave?", link: "Voltar a ligar os bancos" },
    unsubscribe: "Deixar de receber alertas de ligações bancárias",
    footer: (brand) => `Recebes este email porque tens um banco ligado à tua conta ${brand}.`,
  },
  es: {
    kinds: {
      access_ended: {
        subject: (bank, brand) => `${brand} ya no puede leer ${bank}`,
        preheader: (_bank, date) => `La autorización terminó el ${date}. Vuelve a conectar para mantener tus cuentas al día.`,
        heading: "Es hora de volver a conectar tu banco",
        intro: (bank, brand, date) =>
          `La autorización de ${brand} para leer tus cuentas de ${bank} terminó el ${date}, así que ya no llegan nuevas transacciones ni saldos. Vuelve a conectar para mantenerlas al día. Tus cuentas y tu historial se quedan como están.`,
      },
      consent_expiring_7d: {
        subject: (bank, _brand, date) => `Tu conexión con ${bank} termina el ${date}`,
        preheader: (bank, date) => `Vuelve a conectar ${bank} antes del ${date} para que siga sincronizándose.`,
        heading: "Es hora de renovar la conexión con tu banco",
        intro: (bank, brand, date) =>
          `${brand} puede leer ${bank} hasta el ${date}. Después, las nuevas transacciones y los saldos dejarán de sincronizarse. Volver a conectar lleva un minuto y conserva tus cuentas y tu historial.`,
      },
      consent_expiring_1d: {
        subject: (bank) => `Tu conexión con ${bank} termina en menos de un día`,
        preheader: (bank, date) => `El acceso a ${bank} termina el ${date}. Vuelve a conectar ahora para que siga sincronizándose.`,
        heading: "La conexión con tu banco termina pronto",
        intro: (bank, _brand, date) =>
          `El acceso a ${bank} termina el ${date}. Vuelve a conectar ahora para que las nuevas transacciones y los saldos se sigan sincronizando. Tus cuentas y tu historial se quedan como están.`,
      },
      consent_revoked: {
        subject: (bank, brand) => `${bank} ha dejado de compartir datos con ${brand}`,
        preheader: (bank) => `${bank} terminó la conexión antes de tiempo. Vuelve a conectar para reanudar la sincronización.`,
        heading: "Tu banco terminó la conexión",
        intro: (bank, brand) =>
          `${bank} terminó el acceso de ${brand} antes de que caducara, así que tus cuentas de ese banco ya no se actualizan. Vuelve a conectar para reanudar la sincronización. Tus cuentas y tu historial se quedan como están.`,
      },
      sync_failing: {
        subject: (bank) => `No podemos actualizar ${bank}`,
        preheader: (bank, date) => `${bank} no se actualiza desde el ${date}. Volver a conectar suele solucionarlo.`,
        heading: "Tu banco no se está sincronizando",
        intro: (bank, _brand, date) =>
          `No hemos podido actualizar tus cuentas de ${bank} desde el ${date}. Volver a conectar el banco suele solucionarlo. Si sigue fallando, revisa tu clave de Enable Banking en la configuración.`,
      },
    },
    syncFailingAtProvider: {
      subject: (bank) => `No podemos actualizar ${bank}: tu aplicación de Enable Banking no está activa`,
      preheader: (bank, date) => `${bank} no se actualiza desde el ${date}. Tu aplicación de Enable Banking ya no está activa.`,
      heading: "Tu aplicación de Enable Banking no está activa",
      intro: (bank, _brand, date) =>
        `No hemos podido actualizar tus cuentas de ${bank} desde el ${date}, porque Enable Banking dice que tu aplicación ya no está activa. Volver a conectar el banco, por sí solo, no lo soluciona. Reactiva la aplicación en el Panel de Control de Enable Banking. O registra una nueva, añade su clave en Configuración → Proveedor bancario y vuelve a conectar cada banco.`,
    },
    syncFailingBankNotResponding: {
      subject: (bank) => `${bank} no responde`,
      preheader: (bank, date) => `${bank} no responde desde el ${date}. Si sigue fallando, volver a conectar el banco puede ayudar.`,
      heading: "Tu banco no responde",
      intro: (bank, _brand, date) =>
        `No hemos podido actualizar tus cuentas de ${bank} desde el ${date}, porque el banco no responde. Suele ser un problema del banco que se resuelve solo, y seguimos intentándolo. Si sigue fallando, volver a conectar el banco puede ayudar.`,
    },
    cta: "Volver a conectar el banco",
    ctaAtProvider: "Abrir la configuración del proveedor bancario",
    reconnectAtProvider: { lead: "¿Has añadido una clave nueva?", link: "Volver a conectar los bancos" },
    unsubscribe: "Dejar de recibir alertas de conexiones bancarias",
    footer: (brand) => `Recibes este correo porque tienes un banco conectado a tu cuenta de ${brand}.`,
  },
  it: {
    kinds: {
      access_ended: {
        subject: (bank, brand) => `${brand} non può più leggere i dati di ${bank}`,
        preheader: (_bank, date) => `L'autorizzazione è scaduta il ${date}. Ricollega la banca per mantenere aggiornati i conti.`,
        heading: "È ora di ricollegare la tua banca",
        intro: (bank, brand, date) =>
          `L'autorizzazione di ${brand} a leggere i tuoi conti ${bank} è scaduta il ${date}, quindi non arrivano più nuove transazioni e saldi. Ricollega la banca per mantenerli aggiornati. I tuoi conti e lo storico restano come sono.`,
      },
      consent_expiring_7d: {
        subject: (bank, _brand, date) => `La tua connessione con ${bank} scade il ${date}`,
        preheader: (bank, date) => `Ricollega ${bank} entro il ${date} perché continui a sincronizzarsi.`,
        heading: "È ora di rinnovare la connessione bancaria",
        intro: (bank, brand, date) =>
          `${brand} può leggere i dati di ${bank} fino al ${date}. Dopo quella data, nuove transazioni e saldi non verranno più sincronizzati. Ricollegare la banca richiede un minuto e mantiene i tuoi conti e lo storico.`,
      },
      consent_expiring_1d: {
        subject: (bank) => `La tua connessione con ${bank} scade entro un giorno`,
        preheader: (bank, date) => `L'accesso a ${bank} scade il ${date}. Ricollega ora la banca perché continui a sincronizzarsi.`,
        heading: "La connessione con la tua banca scade a breve",
        intro: (bank, _brand, date) =>
          `L'accesso a ${bank} scade il ${date}. Ricollega ora la banca perché nuove transazioni e saldi continuino a sincronizzarsi. I tuoi conti e lo storico restano come sono.`,
      },
      consent_revoked: {
        subject: (bank, brand) => `${bank} ha smesso di condividere i dati con ${brand}`,
        preheader: (bank) => `${bank} ha chiuso la connessione in anticipo. Ricollega la banca per riprendere la sincronizzazione.`,
        heading: "La tua banca ha chiuso la connessione",
        intro: (bank, brand) =>
          `${bank} ha revocato l'accesso di ${brand} prima della scadenza, quindi i tuoi conti presso quella banca non si aggiornano più. Ricollega la banca per riprendere la sincronizzazione. I tuoi conti e lo storico restano come sono.`,
      },
      sync_failing: {
        subject: (bank) => `Non riusciamo ad aggiornare ${bank}`,
        preheader: (bank, date) => `${bank} non si sincronizza dal ${date}. Di solito basta ricollegare la banca.`,
        heading: "La tua banca non si sincronizza",
        intro: (bank, _brand, date) =>
          `Non riusciamo ad aggiornare i tuoi conti di ${bank} dal ${date}. Di solito basta ricollegare la banca. Se il problema continua, controlla la tua chiave Enable Banking nelle impostazioni.`,
      },
    },
    syncFailingAtProvider: {
      subject: (bank) => `Non riusciamo ad aggiornare ${bank}: la tua applicazione Enable Banking non è attiva`,
      preheader: (bank, date) => `${bank} non si sincronizza dal ${date}. La tua applicazione Enable Banking non è più attiva.`,
      heading: "La tua applicazione Enable Banking non è attiva",
      intro: (bank, _brand, date) =>
        `Non riusciamo ad aggiornare i tuoi conti di ${bank} dal ${date}, perché Enable Banking dice che la tua applicazione non è più attiva. Ricollegare la banca, da solo, non risolve il problema. Riattiva l'applicazione nel Control Panel di Enable Banking. Oppure registrane una nuova, aggiungi la sua chiave in Impostazioni → Provider bancario e ricollega ogni banca.`,
    },
    syncFailingBankNotResponding: {
      subject: (bank) => `${bank} non risponde`,
      preheader: (bank, date) => `${bank} non risponde dal ${date}. Se il problema continua, ricollegare la banca può aiutare.`,
      heading: "La tua banca non risponde",
      intro: (bank, _brand, date) =>
        `Non riusciamo ad aggiornare i tuoi conti di ${bank} dal ${date}, perché la banca non risponde. Di solito il problema è della banca e si risolve da solo, e continuiamo a riprovare. Se il problema continua, ricollegare la banca può aiutare.`,
    },
    cta: "Ricollega la tua banca",
    ctaAtProvider: "Apri le impostazioni del provider bancario",
    reconnectAtProvider: { lead: "Hai aggiunto una nuova chiave?", link: "Ricollega le tue banche" },
    unsubscribe: "Annulla l'iscrizione agli avvisi sulle connessioni bancarie",
    footer: (brand) => `Ricevi questa email perché hai una banca collegata al tuo account ${brand}.`,
  },
  fr: {
    kinds: {
      access_ended: {
        subject: (bank, brand) => `${brand} n’a plus accès à vos comptes ${bank}`,
        preheader: (_bank, date) => `L’autorisation a expiré le ${date}. Reconnectez la banque pour garder vos comptes à jour.`,
        heading: "Il est temps de reconnecter votre banque",
        intro: (bank, brand, date) =>
          `L’autorisation donnée à ${brand} de lire vos comptes ${bank} a expiré le ${date} : les nouvelles transactions et les soldes n’arrivent plus. Reconnectez la banque pour les garder à jour. Vos comptes et leur historique sont conservés.`,
      },
      consent_expiring_7d: {
        subject: (bank, _brand, date) => `Connexion bancaire ${bank} à renouveler avant le ${date}`,
        preheader: (bank, date) => `Reconnectez ${bank} avant le ${date} pour continuer la synchronisation.`,
        heading: "Renouvelez votre connexion bancaire",
        intro: (bank, brand, date) =>
          `${brand} peut lire vos comptes ${bank} jusqu’au ${date}. Ensuite, les nouvelles transactions et les soldes n’arriveront plus. La reconnexion prend une minute et conserve vos comptes et leur historique.`,
      },
      consent_expiring_1d: {
        subject: (bank) => `Votre connexion bancaire ${bank} expire dans moins de 24 heures`,
        preheader: (bank, date) => `L’autorisation de lire vos comptes ${bank} expire le ${date}. Reconnectez la banque dès maintenant pour continuer la synchronisation.`,
        heading: "L’autorisation de votre banque expire bientôt",
        intro: (bank, _brand, date) =>
          `L’autorisation de lire vos comptes ${bank} expire le ${date}. Reconnectez la banque dès maintenant pour que les nouvelles transactions et les soldes continuent d’arriver. Vos comptes et leur historique sont conservés.`,
      },
      consent_revoked: {
        subject: (bank, brand) => `${bank} ne partage plus de données avec ${brand}`,
        preheader: (bank) => `${bank} a mis fin à la connexion plus tôt que prévu. Reconnectez la banque pour reprendre la synchronisation.`,
        heading: "Votre banque a mis fin à la connexion",
        intro: (bank, brand) =>
          `${bank} a mis fin à l’autorisation accordée à ${brand} avant la date prévue : vos comptes dans cette banque ne sont plus mis à jour. Reconnectez-la pour reprendre la synchronisation. Vos comptes et leur historique sont conservés.`,
      },
      sync_failing: {
        subject: (bank) => `Impossible de mettre à jour ${bank}`,
        preheader: (bank, date) => `Aucune synchronisation avec ${bank} depuis le ${date}. En général, il suffit de reconnecter la banque.`,
        heading: "Votre banque ne se synchronise plus",
        intro: (bank, _brand, date) =>
          `Nous n’arrivons plus à mettre à jour vos comptes ${bank} depuis le ${date}. En général, il suffit de reconnecter la banque. Si le problème persiste, vérifiez votre clé Enable Banking dans les réglages.`,
      },
    },
    syncFailingAtProvider: {
      subject: (bank) => `${bank} : votre application Enable Banking n’est plus active`,
      preheader: (bank, date) => `Aucune synchronisation avec ${bank} depuis le ${date}. Votre application Enable Banking n’est plus active.`,
      heading: "Votre application Enable Banking n’est pas active",
      intro: (bank, _brand, date) =>
        `Nous n’arrivons plus à mettre à jour vos comptes ${bank} depuis le ${date}, car Enable Banking indique que votre application n’est plus active. Reconnecter la banque ne suffira pas. Réactivez l’application dans le panneau de contrôle d’Enable Banking. Vous pouvez aussi en enregistrer une nouvelle, ajouter sa clé dans Réglages → Fournisseur de connexion bancaire, puis reconnecter chaque banque.`,
    },
    syncFailingBankNotResponding: {
      subject: (bank) => `${bank} ne répond pas`,
      preheader: (bank, date) => `${bank} ne répond plus depuis le ${date}. Si le problème persiste, reconnecter la banque peut aider.`,
      heading: "Votre banque ne répond pas",
      intro: (bank, _brand, date) =>
        `Nous n’arrivons plus à mettre à jour vos comptes ${bank} depuis le ${date}, car la banque ne répond pas. En général, le problème vient de la banque et se résout tout seul, et nous continuons d’essayer. Si le problème persiste, reconnecter la banque peut aider.`,
    },
    cta: "Reconnecter votre banque",
    ctaAtProvider: "Ouvrir les réglages du fournisseur de connexion bancaire",
    reconnectAtProvider: { lead: "Vous avez ajouté une nouvelle clé ?", link: "Reconnectez vos banques" },
    unsubscribe: "Se désabonner des alertes de connexion bancaire",
    footer: (brand) => `Vous recevez cet e-mail car une banque est connectée à votre compte ${brand}.`,
  },
  de: {
    kinds: {
      access_ended: {
        subject: (bank, brand) => `${brand} kann Ihre Konten bei ${bank} nicht mehr abrufen`,
        preheader: (_bank, date) => `Die Einwilligung ist am ${date} abgelaufen. Verbinden Sie die Bank neu, damit Ihre Konten aktuell bleiben.`,
        heading: "Verbinden Sie Ihre Bank neu",
        intro: (bank, brand, date) =>
          `Die Einwilligung, mit der ${brand} Ihre Konten bei ${bank} abrufen durfte, ist am ${date} abgelaufen. Neue Transaktionen und Salden werden deshalb nicht mehr abgerufen. Verbinden Sie die Bank neu, damit Ihre Konten aktuell bleiben. Konten und Verlauf bleiben erhalten.`,
      },
      consent_expiring_7d: {
        subject: (bank, _brand, date) => `Ihre Einwilligung für ${bank} läuft am ${date} ab`,
        preheader: (bank, date) => `Verbinden Sie ${bank} vor dem ${date} neu, damit die Synchronisierung weiterläuft.`,
        heading: "Erneuern Sie Ihre Bankanbindung",
        intro: (bank, brand, date) =>
          `${brand} kann Ihre Konten bei ${bank} bis zum ${date} abrufen. Danach werden neue Transaktionen und Salden nicht mehr synchronisiert. Die Bank neu zu verbinden dauert eine Minute. Konten und Verlauf bleiben erhalten.`,
      },
      consent_expiring_1d: {
        subject: (bank) => `Ihre Einwilligung für ${bank} läuft in weniger als 24 Stunden ab`,
        preheader: (bank, date) => `Die Einwilligung für ${bank} läuft am ${date} ab. Verbinden Sie die Bank jetzt neu, damit die Synchronisierung weiterläuft.`,
        heading: "Ihre Bankanbindung läuft bald ab",
        intro: (bank, _brand, date) =>
          `Ihre Einwilligung für ${bank} läuft am ${date} ab. Verbinden Sie die Bank jetzt neu, damit neue Transaktionen und Salden weiter synchronisiert werden. Konten und Verlauf bleiben erhalten.`,
      },
      consent_revoked: {
        subject: (bank, brand) => `${bank} übermittelt keine Daten mehr an ${brand}`,
        preheader: (bank) => `${bank} hat die Verbindung vorzeitig beendet. Verbinden Sie die Bank neu, um die Synchronisierung fortzusetzen.`,
        heading: "Ihre Bank hat die Verbindung beendet",
        intro: (bank, brand) =>
          `${bank} hat den Zugriff von ${brand} vorzeitig beendet. Ihre Konten dort werden deshalb nicht mehr aktualisiert. Verbinden Sie die Bank neu, um die Synchronisierung fortzusetzen. Konten und Verlauf bleiben erhalten.`,
      },
      sync_failing: {
        subject: (bank) => `${bank} kann nicht aktualisiert werden`,
        preheader: (bank, date) => `${bank} wurde seit dem ${date} nicht synchronisiert. Meist hilft es, die Bank neu zu verbinden.`,
        heading: "Ihre Bank wird nicht synchronisiert",
        intro: (bank, _brand, date) =>
          `Wir konnten Ihre Konten bei ${bank} seit dem ${date} nicht aktualisieren. Meist hilft es, die Bank neu zu verbinden. Falls das Problem bestehen bleibt, prüfen Sie Ihren Enable-Banking-Schlüssel in den Einstellungen.`,
      },
    },
    syncFailingAtProvider: {
      subject: (bank) => `${bank}: Ihre Enable-Banking-Anwendung ist nicht mehr aktiv`,
      preheader: (bank, date) => `${bank} wurde seit dem ${date} nicht synchronisiert. Ihre Enable-Banking-Anwendung ist nicht mehr aktiv.`,
      heading: "Ihre Enable-Banking-Anwendung ist nicht aktiv",
      intro: (bank, _brand, date) =>
        `Wir konnten Ihre Konten bei ${bank} seit dem ${date} nicht aktualisieren, weil Ihre Anwendung laut Enable Banking nicht mehr aktiv ist. Nur die Bank neu zu verbinden hilft hier nicht. Reaktivieren Sie die Anwendung im „Control Panel“ von Enable Banking. Oder registrieren Sie eine neue, fügen Sie deren Schlüssel unter Einstellungen → Anbieter der Bankanbindung hinzu und verbinden Sie dann jede Bank neu.`,
    },
    syncFailingBankNotResponding: {
      subject: (bank) => `${bank} antwortet nicht`,
      preheader: (bank, date) => `${bank} antwortet seit dem ${date} nicht. Falls das so bleibt, kann es helfen, die Bank neu zu verbinden.`,
      heading: "Ihre Bank antwortet nicht",
      intro: (bank, _brand, date) =>
        `Wir konnten Ihre Konten bei ${bank} seit dem ${date} nicht aktualisieren, weil die Bank nicht antwortet. Meist liegt das an der Bank und gibt sich von selbst. Wir versuchen es weiter. Falls das Problem bestehen bleibt, kann es helfen, die Bank neu zu verbinden.`,
    },
    cta: "Bank neu verbinden",
    ctaAtProvider: "Einstellungen der Bankanbindung",
    reconnectAtProvider: { lead: "Neuen Schlüssel hinzugefügt?", link: "Banken neu verbinden" },
    unsubscribe: "Warnungen zu Bankanbindungen abbestellen",
    footer: (brand) => `Sie erhalten diese E-Mail, weil eine Bank mit Ihrem ${brand}-Konto verbunden ist.`,
  },
};

/** The date the copy of `kind` names: the consent end, past or to come, or the first failed sync. */
export function bankSyncAlertDate(props: Pick<BankSyncAlertEmailProps, "expiryDate" | "failingSinceDate" | "kind">): string {
  if (props.kind === "access_ended" || props.kind === "consent_expiring_7d" || props.kind === "consent_expiring_1d") {
    if (!props.expiryDate?.trim()) throw new TypeError(`expiryDate is required for a ${props.kind} alert`);
    return props.expiryDate;
  }
  if (props.kind === "sync_failing") {
    if (!props.failingSinceDate?.trim()) throw new TypeError("failingSinceDate is required for a sync_failing alert");
    return props.failingSinceDate;
  }
  return "";
}

/** Whether this is a failing sync only the bank data provider can clear, not a reconnect. */
function fixedAtProvider(props: Pick<BankSyncAlertEmailProps, "action" | "bankProviderUrl" | "kind">): boolean {
  if (props.kind !== "sync_failing" || props.action !== "fix-provider-application") return false;
  if (!props.bankProviderUrl?.trim()) throw new TypeError("bankProviderUrl is required for a fix-provider-application alert");
  return true;
}

function kindCopy(props: BankSyncAlertEmailProps): KindCopy {
  const t = COPY[props.language];
  if (fixedAtProvider(props)) return t.syncFailingAtProvider;
  if (props.kind === "sync_failing" && props.reason === "bank-not-responding") return t.syncFailingBankNotResponding;
  return t.kinds[props.kind];
}

export const getBankSyncAlertSubject = (props: BankSyncAlertEmailProps) =>
  kindCopy(props).subject(props.bankName, resolveBrandName(props.brandName), bankSyncAlertDate(props));
export const getBankSyncAlertPreheader = (props: BankSyncAlertEmailProps) =>
  kindCopy(props).preheader(props.bankName, bankSyncAlertDate(props));

/**
 * A bank connection needs the user: its consent ends in about 7 days or within a day, it ended
 * three days ago and nobody reconnected, the bank ended it early, or scheduled syncs have kept failing. A failing sync the bank data provider has
 * to clear (`action: "fix-provider-application"`, the Enable Banking application not active) says so and
 * links to the bank provider settings instead of asking for a reconnect. One whose bank kept failing
 * or timing out (`reason: "bank-not-responding"`) says the bank isn't responding and that a reconnect
 * may help if it persists. Notification mail (bank
 * connection alerts): its unsubscribe turns off that kind only, and the API sends the same link as
 * `List-Unsubscribe`.
 */
export default function BankSyncAlertEmail(props: BankSyncAlertEmailProps) {
  const t = COPY[props.language];
  const copy = kindCopy(props);
  const atProvider = fixedAtProvider(props);
  const brand = resolveBrandName(props.brandName);
  const date = bankSyncAlertDate(props);

  return (
    <TransactionalEmailLayout
      language={props.language}
      preview={copy.preheader(props.bankName, date)}
      firstName={props.firstName}
      heading={copy.heading}
      intro={copy.intro(props.bankName, brand, date)}
      ctaLabel={atProvider ? t.ctaAtProvider : t.cta}
      ctaUrl={campaignUrl(atProvider && props.bankProviderUrl ? props.bankProviderUrl : props.reconnectUrl, "bank_connection_alert")}
      footer={{ kind: "notification", reason: t.footer(brand), settingsUrl: props.settingsUrl, unsubscribeLabel: t.unsubscribe, unsubscribeUrl: props.unsubscribeUrl }}
      brandName={brand}
    >
      {atProvider ? (
        <Text className="m-0 font-sans text-[14px] leading-[22px] text-[#4b5563]">
          {t.reconnectAtProvider.lead}{" "}
          <Link href={campaignUrl(props.reconnectUrl, "bank_connection_alert")} className="text-[#6044b5] underline">
            {t.reconnectAtProvider.link}
          </Link>
        </Text>
      ) : null}
    </TransactionalEmailLayout>
  );
}
