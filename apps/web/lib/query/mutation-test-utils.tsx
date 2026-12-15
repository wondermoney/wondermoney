import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

/**
 * Test support (jsdom): renders a mutation hook against `client`, runs it once
 * with `variables` and waits for it, its `onSuccess` included.
 */
export async function runMutation<V>(
  client: QueryClient,
  useMutationHook: () => { mutateAsync: (variables: V) => Promise<unknown> },
  variables: V,
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(useMutationHook, { wrapper });
  await act(async () => {
    await result.current.mutateAsync(variables);
  });
  unmount();
}
