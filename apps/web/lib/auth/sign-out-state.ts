/**
 * Whether the person ended the session themself in this page load. Queries still mounted while
 * a sign-out lands refetch and answer 401; those are expected, so the query cache neither
 * counts them towards a forced logout nor reports one (`lib/query/query-client.ts`). Every
 * sign-in finishes with a full page load (`completeAuthAndRedirect`), which starts this over.
 */
let signedOut = false;

/** Call before `authClient.signOut()` when the person signs out on purpose. */
export function markSignedOut(): void {
  signedOut = true;
}

export function hasSignedOut(): boolean {
  return signedOut;
}
