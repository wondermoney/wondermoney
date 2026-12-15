import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";

export interface GetCreateRequisitionResponse {
  redirectUrl: string;
}

/**
 * Starts a bank link: `POST /v1/banking/bank/:bankId/start` creates a pending connection in the
 * household and answers the bank's consent URL. A write, so household viewers are refused (403
 * `household_read_only`). `reconnectConnectionId` is the connection the person pressed Reconnect on,
 * or null for a new connection: the API takes an account the bank sends without an IBAN by its name
 * only from that connection, and refuses (404) one the person may not reconnect.
 */
export async function getCreateRequisition(
  bankId: string,
  reconnectConnectionId: null | number = null,
  apiClient: AxiosInstance = api,
): Promise<GetCreateRequisitionResponse> {
  const { data } = await apiClient.post<GetCreateRequisitionResponse>(
    `/v1/banking/bank/${bankId}/start`,
    { reconnectConnectionId },
  );
  return data;
}

/**
 * The bank-connect screens drive the start with `enabled` and retry it with `refetch`, so it stays
 * a query. Every fetch starts a new link, so only `refetch` fetches again: a static `staleTime`
 * keeps remounts and `invalidateQueries` from re-sending the POST (`Infinity` would not stop an
 * invalidation), and `gcTime: 0` drops the answer once no screen shows it, so a re-opened screen
 * never reuses an earlier consent URL.
 */
export default function useCreateRequisition<R = GetCreateRequisitionResponse>(
  bankId: string,
  {
    reconnectConnectionId = null,
    ...options
  }: Omit<
    UseQueryOptions<GetCreateRequisitionResponse, Error, R>,
    "queryKey" | "queryFn"
  > & {
    /** The connection the person pressed Reconnect on; null (the default) for a new connection. */
    reconnectConnectionId?: null | number;
  } = {},
) {
  return useQuery({
    queryKey: ["createRequisition", bankId, reconnectConnectionId],
    queryFn: () => getCreateRequisition(bankId, reconnectConnectionId),
    gcTime: 0,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: "static",
    ...options,
  });
}
