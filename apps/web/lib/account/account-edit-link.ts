/**
 * `/accounts?edit=<accountKey>` opens that account's edit sheet, where its sharing is: the link an
 * account owner gets by email when another member starts to see one of their private accounts
 * (the API's `sendAccountSharedEmail`).
 */
export const ACCOUNT_EDIT_PARAM = "edit";

/** The account key the link names, or null for anything that is not one. */
export function parseAccountEditParam(value: string | null): number | null {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const key = Number(value);
  return Number.isSafeInteger(key) ? key : null;
}
