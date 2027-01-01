import { useMutation } from "@tanstack/react-query";

import api from "../api";
import { API_ERROR_CODE, getApiErrorCode } from "../errors";
import type {
  PortfolioImportAssetMappingDecision,
  PortfolioImportSessionConfirmAssetMappingsRequest,
  PortfolioImportSessionConfirmAssetMappingsResponse,
} from "./importSessionTypes";

// Matches the API's asset mapping request limit.
const MAX_DECISIONS_PER_REQUEST = 100;

export const buildConfirmPortfolioImportAssetMappingsUrl = (
  importSessionId: string | number,
) => `/v1/portfolio-import-sessions/${importSessionId}/asset-mappings`;

export const buildConfirmPortfolioImportAssetMappingsPayload = (
  decisions: PortfolioImportAssetMappingDecision[],
) => ({
  decisions,
});

/** A ticker typed for a group that a server without market data doesn't know. */
export type UnknownImportTicker = { groupId: number; symbol: string };

/**
 * Saves the decisions together. A server without market data refuses all of them over one ticker it
 * doesn't know, without saying which: the tickers are then sent one at a time, so that the known
 * ones are saved. Returns the others.
 */
async function saveDecisions(
  url: string,
  decisions: PortfolioImportAssetMappingDecision[],
): Promise<UnknownImportTicker[]> {
  try {
    await api.patch<PortfolioImportSessionConfirmAssetMappingsResponse>(
      url,
      buildConfirmPortfolioImportAssetMappingsPayload(decisions),
    );
    return [];
  } catch (error) {
    const tickers = decisions.filter(
      (decision) => decision.action === "use_external_symbol",
    );
    if (
      getApiErrorCode(error) !== API_ERROR_CODE.FEATURE_DISABLED ||
      tickers.length === 0
    ) {
      throw error;
    }
    if (decisions.length === 1) {
      return tickers.map(({ groupId, symbol }) => ({ groupId, symbol }));
    }

    const others = decisions.filter(
      (decision) => decision.action !== "use_external_symbol",
    );
    const unknown: UnknownImportTicker[] = [];
    if (others.length > 0) await saveDecisions(url, others);
    for (const ticker of tickers) {
      unknown.push(...(await saveDecisions(url, [ticker])));
    }
    return unknown;
  }
}

/** Resolves with the tickers that could not be saved because the server doesn't know them. */
export default function useConfirmPortfolioImportAssetMappings() {
  return useMutation({
    mutationFn: async ({
      importSessionId,
      decisions,
    }: PortfolioImportSessionConfirmAssetMappingsRequest) => {
      const url = buildConfirmPortfolioImportAssetMappingsUrl(importSessionId);
      const unknown: UnknownImportTicker[] = [];
      for (
        let start = 0;
        start < decisions.length;
        start += MAX_DECISIONS_PER_REQUEST
      ) {
        const batch = decisions.slice(start, start + MAX_DECISIONS_PER_REQUEST);
        unknown.push(...(await saveDecisions(url, batch)));
      }
      return unknown;
    },
  });
}
