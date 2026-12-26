import { isAxiosError } from "axios";

// A missing capability is a 404. A supported chart without data returns an empty list.
export function isMarketDataNotCovered(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 404;
}
