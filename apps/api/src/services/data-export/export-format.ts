/**
 * The WonderMoney export format: a zip that a person can open in a spreadsheet and that
 * WonderMoney can read back (restore, wondermoney/wondermoney#67).
 *
 * Layout:
 *
 *   manifest.json            format and app version, export time, export-local household and
 *                            member ids, currency, and per-file row counts and SHA-256
 *   data/<entity>.json       one JSON array per entity, one row per line
 *   csv/<name>.csv           spreadsheet copies of the most-used tables
 *
 * Every row has an export-local `id` (1, 2, 3... per file) and refers to other rows by those ids
 * (`accountId`, `categoryId`...). Database keys never leave the server. Currencies are ISO codes;
 * assets are symbol, exchange and ISIN; transaction types, statuses and enums are their stored
 * names. Money is a decimal string (`"-12.3"`), so no amount loses precision in a JSON parser.
 *
 * Versioning: bump the minor version for an additive change (a new file or field a reader may
 * ignore) and the major version when a reader of the old version would misread the file. A
 * restore rejects an unknown major version and migrates older minor versions.
 *
 * Password protection (wondermoney/wondermoney#66):
 *
 * A protected export is the same archive as a standard WinZip AES zip, so 7-Zip, Keka, WinRAR
 * and similar tools open it with the password, without WonderMoney. The layout gains one file:
 *
 *   README.txt               first entry, NOT encrypted: says the archive is protected and how
 *                            to open it ({@link ENCRYPTED_EXPORT_README})
 *   manifest.json, data/*, csv/*
 *                            each encrypted on its own, exactly as described below
 *
 * Every encrypted entry follows the WinZip AE-2 specification
 * (https://www.winzip.com/en/support/aes-encryption/):
 *
 *   - local and central headers: general-purpose flag bit 0 set, compression method 99, and an
 *     AES extra field (id 0x9901) with vendor version 2 ("AE-2"), vendor id "AE", strength 3
 *     (AES-256) and the real compression method (8, deflate). The header CRC-32 is 0 (AE-2).
 *   - data: a 16-byte random salt, a 2-byte password verification value, the ciphertext, and a
 *     10-byte authentication code.
 *   - keys: PBKDF2-HMAC-SHA1 over the UTF-8 password and the salt, 1000 iterations, 66 bytes:
 *     32 for AES-256 (CTR mode, little-endian counter from 1), 32 for HMAC-SHA1, 2 for the
 *     verification value.
 *   - integrity: HMAC-SHA1 over the ciphertext, truncated to 10 bytes. A wrong password fails
 *     the verification value; a changed byte fails the authentication code.
 *
 * The salt is per entry, so two exports of the same data never share a key. The format fixes the
 * key derivation at 1000 PBKDF2 iterations, which is cheap to brute-force: the password rule
 * ({@link EXPORT_PASSWORD_MIN_LENGTH} characters at least) carries the protection, not the KDF.
 *
 * What is not protected: entry names, sizes and dates are in clear in the zip headers, and the
 * central directory is not authenticated. A reader (such as a restore) therefore treats the archive as
 * protected when `manifest.json` is encrypted, and then requires every other entry but README.txt
 * to be AES-encrypted too and to match the manifest's SHA-256: a file swapped, added or removed
 * by someone without the password is caught there (`export-archive-reader.ts`). The manifest has
 * no field for the encryption, so a protected and an unprotected export of the same data hold the
 * same manifest and the format version does not change.
 */
export const EXPORT_FORMAT = 'wondermoney-export';
/**
 * 1.1 added `data/manual-assets.json` and `data/manual-asset-valuations.json`. 1.2 added
 * `data/loan-rate-periods.json` and the `VARIABLE` loan rate type. 1.3 added `securedAssetId` to
 * `data/loans.json`: the manual asset the loan finances, or null. 1.4 added `periodStartDay` to
 * `data/budgets.json`: the day of the month the budget's months start on, 1 to 28.
 * 1.5 added `website` and `logoUrl` to `data/merchants.json`: the https addresses the household set for the
 * merchant, or null.
 * 1.6 added `data/transaction-reimbursements.json`: refunds linked to the expenses they offset.
 * 1.7 added `data/crypto-wallet-addresses.json` and `data/crypto-wallet-tokens.json`: a crypto
 * wallet's (manual asset of kind `crypto_wallet`) public addresses, and the coins and tokens each held
 * at its last sync (`balance` in the token's smallest unit) and whether they count.
 * 1.8 added `data/credit-cards.json` (a card account's statement close and due days, limit and minimum
 * payment), `data/installment-plans.json` and `data/installments.json` (purchases paid in installments
 * and each one's scheduled day and amount), `data/transaction-templates.json` (the member's saved
 * entries), `data/exchange-rate-overrides.json` and `data/price-overrides.json` (the household's own
 * rates per pair and day, and its own prices per security and day). It also added `installmentPlanId`,
 * `installmentNumber`, `installmentUnlinkedPlanId` (the plan a member unlinked the row from by hand),
 * `statementDateOverride` and `transferExchangeRate` to `data/transactions.json`,
 * `position` to `data/accounts.json` (the member's order), `rolloverCarriesOverspend` to
 * `data/budgets.json`, `rolloverEnabled` to `data/budget-categories.json`, `amortizationMethod` and
 * `firstPaymentDate` to `data/loans.json`, `costBasisMethod` to `data/portfolios.json`, and
 * `creditCardDueReminders` to the email notifications in `data/preferences.json`.
 * 1.9 added `shares` to `data/accounts.json`: for a private account, the members it is shared with
 * (`memberId`) and whether each may only view it (`read`) or also change it (`write`).
 * 1.10 added `isJoint` to `data/accounts.json` (a joint account's money counts as Shared) and
 * `attributedMemberId` and `attributedToShared` to `data/transactions.json` (who the row's money is
 * attributed to, "Spent by", when not its account's default; at most one is set).
 * 1.11 added expense groups: `data/expense-groups.json`, `data/expense-group-members.json` (a person
 * of the household carries `householdMemberId`, anyone else null), `data/expense-group-expenses.json`
 * (a transaction shared in a group and who paid it) and `data/expense-group-settlements.json`, and
 * `memberId` to `data/transaction-splits.json`: the group member whose share the line is, or null.
 * 1.12 added `ownerMemberId` to `data/budgets.json`: the member a personal budget belongs to, or null
 * for a household budget. An export holds the household's budgets and the exporting member's own
 * personal ones, never another member's.
 * 1.13 added `ownership` to `data/accounts.json`: each member's share of the account in per-member net
 * worth (`memberId`, `basisPoints` with 10000 for 100%), adding up to 10000, or empty when the account
 * is not split. The shares of people no longer in the household are one entry with `memberId: null`.
 * 1.14 changed no field: `data/merchants.json` holds a merchant with no household (`global: true`)
 * only when a transaction in the export uses it, and a template or learned category naming any other
 * merchant the member may not use comes without it (`merchantId: null`) or is left out
 * (wondermoney/wondermoney#1481). A restore reuses such a merchant only when the household's own
 * transactions use it, and otherwise creates the household's own.
 * 1.15 adds recurring detection scores and version to `data/recurring-series.json`.
 * 1.16 writes the effective settlement amount to `csv/transactions.csv`, including edits.
 * 1.17 adds `bankMerchantName` to `data/transactions.json`: the bank's latest merchant name,
 * independent of the merchant a person or a rule chose.
 * 1.18 adds `appPreferences` to `data/preferences.json`: the exporting member's app preferences
 * document (`dashboardLayout`, the home sections' order and visibility; `onboardingGoals`; `aiHidden`;
 * `previewFeatures`) as the app reads it, or null when the stored document cannot be read. A
 * restore applies it to the restoring member only, replacing their whole document (a key the
 * archive lacks takes its default); an older export leaves theirs as it is.
 * 1.19 corrects two flags (wondermoney/wondermoney#1736). `bankLinked` in `data/accounts.json` is true
 * for a SimpleFIN account too. `bankSynced` in `data/transactions.json` is true only for a row the
 * bank sent: before, it was also true for one imported from a statement file. A rule naming a deleted
 * account is exported without that account instead of left out; an account condition may then have
 * no `values`.
 * 1.20 added `currentBalanceIncludesUntil` to `data/goals.json`: the end of the last day whose payments a
 * debt goal's balance already includes, as an ISO time with its UTC offset, or null when it is not known.
 * It added `currentBalanceEnteredAt` there too, and `createdAt` to `data/goal-transaction-fundings.json`:
 * what a goal had spent when its balance was entered is in the balance, whatever the payment's date.
 * There, and in `data/goal-activities.json`, `inBalanceWhenSpent` says whether the balance already
 * included the payment when it was linked. An activity has it with `countedAmount`, what still counts
 * of a debt goal's spending whose payment is not in the file (deleted, or on an account the member
 * cannot see); both are null on any other activity.
 * 1.21 added `fxStatus` to `data/transactions.json`: how the row's amounts were converted, `exact`,
 * `provisional` (at an estimated rate, so a better one works them out again), `missing` or null. A
 * restore of an older export works out which are estimates from the rates it finds. It added
 * `openingBalanceStatedAt` to `data/accounts.json`: when a person last set the opening balance, or null.
 * 1.22 added `settlementBasis` to `data/transactions.json`: where the row's amount in its account's
 * currency came from, `stated` (by the person, the file or the bank), `exact` or `estimated` (worked
 * out, the latter at a rate too old for its day, so a better one works it out again), or null when
 * not known. A restore of an older export goes by `fxStatus` and the rates it finds.
 * 1.23 changed no field. `amount` in `data/budget-incomes.json` can have more than two decimals, in a
 * currency that has them (KWD). In `csv/holdings.csv`, `current_price` has the decimals the market quotes instead
 * of two, and under 0.1 at least four significant digits. No number is written with an exponent.
 * 1.24 added `importReminders` to the email notifications in `data/preferences.json`.
 * 1.25 removed `data/transaction-templates.json`: the app no longer has transaction templates. A
 * restore of an older export ignores the file.
 * 1.26 writes the viewer's trade day in `csv/portfolio-transactions.csv`. The JSON backup
 * keeps the original timestamp for restore.
 * 1.27 added `data/transaction-match-dismissals.json`: the pairs of a transaction entered by hand and
 * one from the bank that a person kept as two payments.
 * 1.28 added `bankDate` to `data/transactions.json`: the bank's own date of a transaction whose `date` a
 * person chose instead, or null when `date` is the bank's or the row's only one.
 * 1.29 added `bankWait` to `data/transactions.json`, for an entry typed on a bank-connected account:
 * `in_balance` when a person said the bank's balance has it, `unanswered` (and no `balance`) while nobody
 * did, else null. A restored account has no bank connection to wait for, so a restore makes an unanswered
 * entry one of its account's balance, as removing the connection does.
 *
 * 1.36 adds `oneTimeMonth` to `data/budget-incomes.json`, the budget month (YYYYMM) receiving a
 * one-time payment in full. Null or absent means a monthly equivalent shared by every month.
 *
 * 1.35 adds `adjustment` to `data/budget-categories.json`: the amount set for that month on top of its
 * plan and of what rollover carries in, negative when it takes out, or null for none.
 *
 * 1.34 adds `countsGoals` to `data/budgets.json`: whether the household chose the budget to count its
 * goals in Left to plan. At most one household budget has it.
 *
 * 1.33 adds `manualTransferRole` to `data/transactions.json` for explicitly paired transfers.
 *
 * 1.32 adds personal weekly decisions to preferences, without live references or financial data.
 *
 * 1.31 adds the exporting member's optional Home progress to `data/preferences.json`.
 *
 * 1.30 adds the optional `mcpDiscoveryDismissed` flag to app preferences in `data/preferences.json`.
 *
 * Since every live merchant has a household (wondermoney/wondermoney#1509), an export writes
 * `global: false` for each merchant, and a restore gives a `global: true` merchant of an older export
 * to the household as its own, like any other. The format did not change, so the version did not
 * either.
 */
export const EXPORT_FORMAT_VERSION = '1.36';

export interface ExportManifest {
  appVersion: string;
  /** The household's display currency: the exporting member's currency. */
  currency: null | string;
  exportedAt: string;
  /** The member who made the export, by their id in `data/members.json`. */
  exportedBy: { memberId: number };
  files: ExportManifestFile[];
  format: typeof EXPORT_FORMAT;
  formatVersion: typeof EXPORT_FORMAT_VERSION;
  household: { id: number; ownerMemberId: null | number };
  /**
   * What the export holds: everything the exporting member can see in their household. The other
   * member's private accounts, and everything that hangs off them, are left out.
   */
  scope: 'member-visible';
}

export interface ExportManifestFile {
  bytes: number;
  path: string;
  rows: number;
  sha256: string;
}

/** The shortest password a protected export accepts, in characters (Unicode code points). */
export const EXPORT_PASSWORD_MIN_LENGTH = 16;
/** The longest, to bound the work one request can ask for. */
export const EXPORT_PASSWORD_MAX_LENGTH = 256;

export const ENCRYPTED_EXPORT_README_PATH = 'README.txt';

/** The one unencrypted file of a protected export, in the languages the app speaks. */
export const ENCRYPTED_EXPORT_README = `WonderMoney data export (password protected)

The files in this archive are encrypted with AES-256 (WinZip AES). Open it with 7-Zip
(Windows, Linux), Keka (macOS), WinRAR, or WonderMoney's restore, and enter the password you
chose when you started the export. The built-in zip tools of some systems cannot open
encrypted archives. A forgotten password cannot be recovered: start a new export instead.

---

Exportação de dados WonderMoney (protegida por palavra-passe)

Os ficheiros deste arquivo estão cifrados com AES-256 (WinZip AES). Abre-o com o 7-Zip
(Windows, Linux), o Keka (macOS), o WinRAR ou o restauro do WonderMoney, e introduz a
palavra-passe que escolheste ao iniciar a exportação. As ferramentas de zip integradas de alguns
sistemas não abrem arquivos cifrados. Uma palavra-passe esquecida não pode ser recuperada:
inicia uma nova exportação.

---

Exportación de datos de WonderMoney (protegida con contraseña)

Los archivos de este zip están cifrados con AES-256 (WinZip AES). Ábrelo con 7-Zip
(Windows, Linux), Keka (macOS), WinRAR o la restauración de WonderMoney, e introduce la
contraseña que elegiste al iniciar la exportación. Las herramientas de zip integradas de algunos
sistemas no abren archivos cifrados. Una contraseña olvidada no se puede recuperar: inicia una
nueva exportación.

---

Esportazione dei dati di WonderMoney (protetta da password)

I file di questo archivio sono cifrati con AES-256 (WinZip AES). Aprilo con 7-Zip
(Windows, Linux), Keka (macOS), WinRAR o il ripristino di WonderMoney e inserisci la password
che hai scelto quando hai avviato l'esportazione. Gli strumenti zip integrati di alcuni sistemi
non aprono gli archivi cifrati. Una password dimenticata non si può recuperare: avvia una nuova
esportazione.

---

Export de données WonderMoney (protégé par mot de passe)

Les fichiers de cette archive sont chiffrés en AES-256 (WinZip AES). Ouvrez-la avec 7-Zip
(Windows, Linux), Keka (macOS), WinRAR ou la restauration de WonderMoney, puis saisissez le mot de
passe choisi au lancement de l’export. Les outils zip intégrés de certains systèmes n’ouvrent pas
les archives chiffrées. Un mot de passe oublié ne peut pas être récupéré\u202f: lancez un nouvel export.

---

WonderMoney-Datenexport (passwortgeschützt)

Die Dateien in diesem Archiv sind mit AES-256 (WinZip AES) verschlüsselt. Öffnen Sie es mit 7-Zip
(Windows, Linux), Keka (macOS), WinRAR oder der Wiederherstellung von WonderMoney und geben Sie das
Passwort ein, das Sie beim Start des Exports gewählt haben. Die integrierten ZIP-Programme mancher
Systeme können verschlüsselte Archive nicht öffnen. Ein vergessenes Passwort lässt sich nicht
wiederherstellen: Starten Sie dann einen neuen Export.
`;

/** `wondermoney-export-2026-11-08.zip`, dated in UTC. */
export function exportFileName(at: Date): string {
  return `wondermoney-export-${at.toISOString().slice(0, 10)}.zip`;
}
