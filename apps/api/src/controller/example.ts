import type { Request, Response } from 'express';

import { authedContext } from '@middleware/authed-context';

/** The example household's name, which stands where the person's own would. */
export function getExampleHousehold(req: Request, res: Response) {
  const { tenant } = authedContext(req);
  return res.json({ household: { name: tenant.name } });
}
