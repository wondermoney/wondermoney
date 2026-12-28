import type { AxiosInstance } from "axios";

import api from "@/lib/api/api";

/** `/v1/net-worth` is `/v1/example/net-worth`: the same route, of the example household. */
export function exampleUrl(url: string): string {
  if (!url.startsWith("/v1/")) throw new Error(`Not an API route: ${url}`);
  return `/v1/example/${url.slice("/v1/".length)}`;
}

/**
 * The example household's API client, for the request functions of `lib/api`, which all take one.
 * Every request goes under `/v1/example`, which answers nothing about the person's own household,
 * and reading is all it can do: there is no `post` on it to call by mistake.
 */
export const exampleApi = {
  get: (url: string, config?: Parameters<AxiosInstance["get"]>[1]) =>
    api.get(exampleUrl(url), config),
} as AxiosInstance;
