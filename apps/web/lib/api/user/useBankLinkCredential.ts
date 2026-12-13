import { useInstanceBankSyncCredentials } from "../instance/useInstance";
import useEnableBankingCredential from "./useEnableBankingCredential";
import { type Profile, useProfileField } from "./useProfile";

/**
 * Whether the signed-in person can link a bank right now, and so whether the "add your Enable
 * Banking key" step shows. They can with an active key of their own, or when the server's shared
 * credential covers their household (`bankSyncCredentials` on the profile). Their own key is used
 * whenever they have one.
 */
export interface BankLinkCredential {
  /** A bank can be linked: list banks and start the consent. */
  canLink: boolean;
  /** Neither key is available: show the credential step instead of the bank list. */
  credentialRequired: boolean;
  /** Still finding out. */
  loading: boolean;
  /**
   * When a link uses the person's own key: how many banks it has linked, so the bank step tells a
   * first link (pick the bank the application was activated with) from a later one (link the bank
   * in Enable Banking's Control Panel first). Null with the server's shared key, or when unknown.
   */
  ownKeyBanksLinked: number | null;
  /**
   * The server has a shared credential that does not cover this household (it serves one
   * household), so the credential step says why a key of their own is still needed.
   */
  sharedCredentialUnavailable: boolean;
}

type BankSyncCredentials = "instance" | "user";

export interface BankLinkCredentialInput {
  /** This household's answer from the profile; undefined from an older API or on error. */
  callerCredentials: BankSyncCredentials | undefined;
  callerLoading: boolean;
  /** The server's answer from `GET /v1/instance`. */
  instanceCredentials: BankSyncCredentials | undefined;
  ownCredentialActive: boolean;
  /** `banksLinked` of the person's own key, when the API reports it. */
  ownCredentialBanksLinked?: number;
  ownCredentialLoading: boolean;
}

export function resolveBankLinkCredential(
  input: BankLinkCredentialInput,
): BankLinkCredential {
  if (input.ownCredentialActive || input.callerCredentials === "instance") {
    return {
      canLink: true,
      credentialRequired: false,
      loading: false,
      ownKeyBanksLinked: input.ownCredentialActive
        ? (input.ownCredentialBanksLinked ?? null)
        : null,
      sharedCredentialUnavailable: false,
    };
  }
  if (input.ownCredentialLoading || input.callerLoading) {
    return {
      canLink: false,
      credentialRequired: false,
      loading: true,
      ownKeyBanksLinked: null,
      sharedCredentialUnavailable: false,
    };
  }
  return {
    canLink: false,
    credentialRequired: true,
    loading: false,
    ownKeyBanksLinked: null,
    sharedCredentialUnavailable: input.instanceCredentials === "instance",
  };
}

const selectBankSyncCredentials = (
  profile: Profile,
): BankSyncCredentials => profile.bankSyncCredentials ?? "user";

/**
 * `enabled: false` makes no request (for a caller that only sometimes needs the answer); the
 * result then reads as still loading.
 */
export default function useBankLinkCredential({
  enabled = true,
}: { enabled?: boolean } = {}): BankLinkCredential {
  const own = useEnableBankingCredential({ enabled });
  const caller = useProfileField(selectBankSyncCredentials, { enabled });
  const instanceCredentials = useInstanceBankSyncCredentials();
  return resolveBankLinkCredential({
    callerCredentials: caller.data,
    callerLoading: caller.isLoading,
    instanceCredentials,
    ownCredentialActive: own.data?.status === "active",
    ownCredentialBanksLinked: own.data?.banksLinked,
    ownCredentialLoading: own.isLoading || !enabled,
  });
}
