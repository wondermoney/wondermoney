import express from 'express';

import {
  createLoan,
  createLoanAdjustment,
  createLoanRatePeriod,
  deleteLoan,
  deleteLoanAdjustment,
  deleteLoanRatePeriod,
  deleteLoanRepayment,
  getLoan,
  getLoanOverview,
  getLoanProjection,
  getLoanSchedule,
  getLoanSummary,
  linkLoanRepayment,
  listLoanAdjustments,
  listLoanRatePeriods,
  listLoanRepaymentCandidates,
  listLoanRepayments,
  listLoans,
  updateLoan,
  updateLoanAdjustment,
  updateLoanRatePeriod,
  updateLoanRepayment,
} from '@controller/loan';
import { savedOnce } from '@middleware/request-key';
import { loanStillOwned, securedAssetStillVisible } from '@middleware/request-key-access';

const router = express.Router();

router.get('/overview', getLoanOverview);
router.get('/', listLoans);
router.post('/', savedOnce({ stillAllowed: securedAssetStillVisible }), createLoan);
router.get('/:loanId/summary', getLoanSummary);
router.get('/:loanId/adjustments', listLoanAdjustments);
router.post('/:loanId/adjustments', savedOnce({ stillAllowed: loanStillOwned }), createLoanAdjustment);
router.patch('/:loanId/adjustments/:adjustmentId', updateLoanAdjustment);
router.delete('/:loanId/adjustments/:adjustmentId', deleteLoanAdjustment);
router.get('/:loanId/rate-periods', listLoanRatePeriods);
router.post('/:loanId/rate-periods', savedOnce({ stillAllowed: loanStillOwned }), createLoanRatePeriod);
router.patch('/:loanId/rate-periods/:ratePeriodId', updateLoanRatePeriod);
router.delete('/:loanId/rate-periods/:ratePeriodId', deleteLoanRatePeriod);
router.get('/:loanId/projection', getLoanProjection);
router.get('/:loanId/schedule', getLoanSchedule);
router.get('/:loanId/repayments', listLoanRepayments);
router.get('/:loanId/repayment-candidates', listLoanRepaymentCandidates);
router.post('/:loanId/repayments/link', linkLoanRepayment);
router.patch('/:loanId/repayments/:repaymentLinkId', updateLoanRepayment);
router.delete('/:loanId/repayments/:repaymentLinkId', deleteLoanRepayment);
router.get('/:loanId', getLoan);
router.patch('/:loanId', updateLoan);
router.delete('/:loanId', deleteLoan);

export default router;
