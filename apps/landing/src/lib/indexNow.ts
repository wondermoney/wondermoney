// IndexNow (https://www.indexnow.org/documentation): the site's key and where the site serves it.
// The key comes from the INDEXNOW_KEY environment variable (Vercel, the landing project), never
// from code. src/pages/indexnow-key.txt.ts serves it and scripts/indexnow-submit.mjs submits the
// changed URLs with it after a production build. The logic is packages/indexnow, which the docs
// site shares. Setup: docs/ai-referral-measurement.md.
export { INDEXNOW_KEY_PATH, indexNowKey, indexNowKeyResponse, isIndexNowKey } from "@wondermoney/indexnow"
