import LoanDetailClient from "./loan-detail-client";

export default async function LoanDetailPage({ params }: { params: Promise<{ loanId: string }> }) {
  const { loanId } = await params;

  return <LoanDetailClient loanId={loanId} />;
}
