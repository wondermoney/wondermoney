import { notFound } from "next/navigation";

import { ExpenseGroupDetail } from "@/components/expense-group/ExpenseGroupDetail";

export default async function GroupDetailPage({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  const id = Number(groupId);
  if (!Number.isInteger(id) || id <= 0) notFound();

  return <ExpenseGroupDetail groupId={id} />;
}
