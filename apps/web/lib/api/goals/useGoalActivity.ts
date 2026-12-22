import { useInfiniteQuery } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";
import { useMemo } from "react";

import api from "../api";
import { goalActivityQueryKey } from "./keys";
import type { GetGoalActivityResponse, GoalActivity } from "./types";

/** Entries per page; the API's own default. */
export const GOAL_ACTIVITY_PAGE_SIZE = 25;

export async function getGoalActivity(
  goalKey: number,
  offset: number,
  apiClient: AxiosInstance = api,
): Promise<GetGoalActivityResponse> {
  const { data } = await apiClient.get<GetGoalActivityResponse>(`/v1/goals/${goalKey}/activity`, {
    params: { limit: GOAL_ACTIVITY_PAGE_SIZE, offset },
  });
  return data;
}

/** The offset of the page after `lastPage`, or undefined once every entry the API counts is loaded. */
export function nextGoalActivityOffset(lastPage: GetGoalActivityResponse) {
  const next = lastPage.offset + lastPage.activities.length;
  return lastPage.activities.length > 0 && next < lastPage.total ? next : undefined;
}

/**
 * A goal's activity, newest first, a page at a time: "Load more" calls `loadMore` until every
 * entry the API counts (`total`) is loaded. An entry added while paging shifts the offsets, so a
 * page can repeat one already loaded; it is listed once.
 */
export default function useGoalActivity(goalKey: number) {
  const query = useInfiniteQuery({
    queryKey: goalActivityQueryKey(goalKey),
    queryFn: ({ pageParam }: { pageParam: number }) => getGoalActivity(goalKey, pageParam),
    initialPageParam: 0,
    getNextPageParam: nextGoalActivityOffset,
    enabled: Number.isInteger(goalKey) && goalKey > 0,
  });
  const activities = useMemo(() => {
    const unique = new Map<number, GoalActivity>();
    for (const page of query.data?.pages ?? []) {
      for (const activity of page.activities) {
        if (!unique.has(activity.goalActivityKey)) unique.set(activity.goalActivityKey, activity);
      }
    }
    return [...unique.values()];
  }, [query.data?.pages]);

  return {
    activities,
    hasMore: query.hasNextPage,
    isError: query.isError,
    isLoading: query.isLoading,
    isLoadingMore: query.isFetchingNextPage,
    isLoadMoreError: query.isFetchNextPageError,
    loadMore: () => void query.fetchNextPage(),
    retry: () => void query.refetch(),
  };
}

export type GoalActivityPages = ReturnType<typeof useGoalActivity>;
