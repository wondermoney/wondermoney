// GET /indexnow-key.txt: the IndexNow key, which search engines fetch to check that a submission
// came from this site (scripts/indexnow-submit.mjs, packages/indexnow). Read from INDEXNOW_KEY at
// request time, so it follows the environment variable; 404 when none is set.
import { indexNowKeyResponse } from '@wondermoney/indexnow';

export const dynamic = 'force-dynamic';

export function GET() {
  return indexNowKeyResponse(process.env);
}
