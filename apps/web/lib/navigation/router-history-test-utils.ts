import { vi } from "vitest";

/**
 * Opens `address` with the rule of Next's patched `history.replaceState` (next's `app-router.js`),
 * where no Next router runs: a write that carries the router's own `__NA` state moves only the
 * address bar, and any other also updates what `useSearchParams` returns, here `searchParams()`.
 */
export function openWithRouterHistory(address: string) {
  window.history.replaceState({ __NA: true }, "", address);
  let searchParams = new URLSearchParams(window.location.search);
  const write = window.history.replaceState.bind(window.history);
  const patched = vi
    .spyOn(window.history, "replaceState")
    .mockImplementation((state, unused, url) => {
      if (!state?.__NA && url)
        searchParams = new URL(url, window.location.href).searchParams;
      write(state?.__NA ? state : { ...state, __NA: true }, unused, url);
    });
  return {
    searchParams: () => searchParams,
    restore: () => patched.mockRestore(),
  };
}
