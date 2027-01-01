import { notFound } from "next/navigation";

import GoalDetailClient from "./goal-detail-client";

export default async function GoalPage({ params }: { params: Promise<{ goalKey: string }> }) {
  const { goalKey: goalKeyParam } = await params;
  const goalKey = Number(goalKeyParam);

  if (!Number.isInteger(goalKey) || goalKey <= 0) {
    notFound();
  }

  return <GoalDetailClient goalKey={goalKey} />;
}
