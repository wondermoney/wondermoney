import type { Request } from 'express';
import { z, ZodError } from 'zod';
import { fromZodError } from 'zod-validation-error';

import { scrubDatabaseError } from '@utils/database-error';
import { BadRequestError, InternalServerError } from '@utils/errors';

export async function zParse<T extends z.ZodType>(schema: T, req: Request): Promise<z.output<T>> {
  try {
    return await schema.parseAsync(req);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new BadRequestError(fromZodError(error).toString());
    }
    const err = new InternalServerError('An unexpected error occurred');
    const reported = scrubDatabaseError(error);
    err.stack = reported instanceof Error ? reported.stack : undefined;
    throw err;
  }
}
