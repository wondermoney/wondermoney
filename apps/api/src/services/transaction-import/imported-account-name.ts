import { type AccountLanguage, copyLocale, type CopyLocale } from '@utils/account-language';

/** The longest account name the column holds (`account.account_name`, `varchar(255)`). */
const ACCOUNT_NAME_MAX_LENGTH = 255;

/** What an account is called when neither the file's label nor the file's name has any text. */
const IMPORTED_ACCOUNT: Readonly<Record<CopyLocale, string>> = {
  de: 'Importiertes Konto',
  en: 'Imported account',
  es: 'Cuenta importada',
  fr: 'Compte importé',
  it: 'Conto importato',
  pt: 'Conta importada',
};

/**
 * The name of the manual account an import creates for one of the file's accounts: its label,
 * trimmed. A label with no text (a file can write one as spaces) falls back to the file's name
 * without its extension, and then to "Imported account" in the person's language, so the account is
 * never saved without a name.
 */
export function importedAccountName(label: string, context: { fileName: null | string | undefined; language: AccountLanguage }): string {
  const name = label.trim() || fileStem(context.fileName) || IMPORTED_ACCOUNT[copyLocale(context.language)];
  return name.slice(0, ACCOUNT_NAME_MAX_LENGTH);
}

/** `Joint budget.csv` → `Joint budget`; a name that is only an extension (`.qif`) stays whole. */
function fileStem(fileName: null | string | undefined): string {
  const trimmed = fileName?.trim() ?? '';
  const dot = trimmed.lastIndexOf('.');
  return (dot > 0 ? trimmed.slice(0, dot).trim() : '') || trimmed;
}
