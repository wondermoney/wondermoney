import InstallmentPlanClient from "./installment-plan-client";

export default async function InstallmentPlanPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;

  return <InstallmentPlanClient planId={planId} />;
}
