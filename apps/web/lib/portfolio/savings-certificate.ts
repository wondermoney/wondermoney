/** Whether an asset is one of the catalogue's Certificados de Aforro (`CA-SERIE-A` to `CA-SERIE-F`). */
export function isSavingsCertificateSymbol(symbol: string): boolean {
  return symbol.startsWith("CA-SERIE-");
}
