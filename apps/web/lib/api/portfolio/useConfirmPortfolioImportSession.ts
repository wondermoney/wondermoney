import { useMutation } from "@tanstack/react-query";

import api from "../api";
import type {
  PortfolioImportSessionConfirmResponse,
  PortfolioImportSessionRequest,
} from "./importSessionTypes";

export const buildConfirmPortfolioImportSessionUrl = (importSessionId: string | number) =>
  `/v1/portfolio-import-sessions/${importSessionId}/confirm`;

export default function useConfirmPortfolioImportSession() {
  return useMutation({
    mutationFn: ({ importSessionId }: PortfolioImportSessionRequest) =>
      api.post<PortfolioImportSessionConfirmResponse>(
        buildConfirmPortfolioImportSessionUrl(importSessionId),
      ),
  });
}
