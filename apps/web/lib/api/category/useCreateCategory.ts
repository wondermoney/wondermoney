import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";

import api from "../api";

export interface CreateCategoryRequest {
  name: string;
  icon?: string;
  color?: string;
  parentCategoryKey?: string;
  countsAsSpending?: boolean;
}

export interface CreateCategoryResponse {
  category: {
    categoryKey: number;
    name: string;
    icon?: string;
    color?: string;
    countsAsSpending?: boolean;
  };
}

const useCreateCategory = () => {
  return useAdditiveMutation({
    lists: [["categories"]],
    mutationFn: (
      {
        name,
        icon,
        color,
        parentCategoryKey,
        countsAsSpending,
      }: CreateCategoryRequest,
      keyed,
    ) =>
      api.post<CreateCategoryResponse>(
        `/v1/category`,
        { name, icon, color, parentCategoryKey, countsAsSpending },
        keyed,
      ),
  });
};

export default useCreateCategory;
