import { useMutation, useQueryClient } from "@tanstack/react-query";

import api from "../api";

/** Omit unchanged fields. Send null to remove a saved last name. */
export interface ProfileNameRequest {
  firstName?: string;
  lastName?: string | null;
}

/** `PATCH /v1/user/:userId`: a person's own name. A household viewer may change theirs too. */
export default function useUpdateProfileName(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: ProfileNameRequest) => {
      await api.patch(`/v1/user/${userId}`, name);
    },
    // Accounts, rows, reports, budgets and the household all carry their members' names, so
    // every query is read again when it is next on screen.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
