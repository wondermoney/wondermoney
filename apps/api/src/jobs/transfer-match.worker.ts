import { DI } from '@app/database/di';
import { retryPendingTransferMatches } from '@service/transaction/transfer-matching-retry.service';

/** Each tick retries saved edits and the committed category batches of terminal rule runs. */
export const handleTransferMatchJob = () => retryPendingTransferMatches(DI.em);
