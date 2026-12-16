import { useMutation } from "@tanstack/react-query";

import api from "../api";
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

export default function useConfirmPortfolioImportAssetMappings() {
  return useMutation({
    mutationFn: async ({
      importSessionId,
      decisions,
    }: PortfolioImportSessionConfirmAssetMappingsRequest) => {
      const url = buildConfirmPortfolioImportAssetMappingsUrl(importSessionId);
      for (
        let start = 0;
        start < decisions.length;
        start += MAX_DECISIONS_PER_REQUEST
      ) {
        const batch = decisions.slice(start, start + MAX_DECISIONS_PER_REQUEST);
        await api.patch<PortfolioImportSessionConfirmAssetMappingsResponse>(
          url,
          buildConfirmPortfolioImportAssetMappingsPayload(batch),
        );
      }
    },
  });
}
