import { offersFirstAnswer } from '@wondermoney/shared';
import type { Request, Response } from 'express';

import { sessionIdOf } from '@controller/push';
import { authedContext } from '@middleware/authed-context';
import { actOnProgress, readProgress } from '@service/home-progress/home-progress';
import { readReminder, setReminder } from '@service/home-progress/weekly-reminder';
import { decideWeek, listWeeks, readWeek } from '@service/home-progress/weekly-reviews';
import { ConflictError, NotFoundError } from '@utils/errors';
import {
  homeProgressCommand,
  homeProgressQuery,
  reviewCommand,
  reviewParams,
  reviewQuery,
} from '@validators/home-progress';
import { zParse } from '@validators/parser';
import { userPreferencesSchema } from '@validators/preferences';
import { weeklyReminderSchema } from '@validators/push';

export async function getHomeProgress(req: Request, res: Response) {
  const actor = spendingMember(req, res);
  const { query } = await zParse(homeProgressQuery, req);
  return res.json(await readProgress(actor, new Date(), query.category, query.month));
}

export async function getWeeklyReminder(req: Request, res: Response) {
  return res.json(await readReminder(spendingMember(req, res), sessionIdOf(req), new Date()));
}

export async function getWeeklyReview(req: Request, res: Response) {
  const actor = spendingMember(req, res);
  const { params } = await zParse(reviewParams, req);
  return res.json(await readWeek(actor, params.ref, new Date()));
}

export async function getWeeklyReviews(req: Request, res: Response) {
  const actor = spendingMember(req, res);
  const { query } = await zParse(reviewQuery, req);
  return res.json(await listWeeks(actor, new Date(), query.before));
}

export async function putWeeklyReminder(req: Request, res: Response) {
  const { body } = await zParse(weeklyReminderSchema, req);
  return res.json(await setReminder(spendingMember(req, res), sessionIdOf(req), body, new Date()));
}

export function spendingMember(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'private, no-store');
  const actor = authedContext(req);
  const preferences = userPreferencesSchema.parse(actor.user.preferences);
  if (!offersFirstAnswer(preferences.previewFeatures, preferences.onboardingGoals))
    throw new NotFoundError('Not found');
  return actor;
}

export async function updateHomeProgress(req: Request, res: Response) {
  const actor = spendingMember(req, res);
  const { body } = await zParse(homeProgressCommand, req);
  return res.json(await actOnProgress(actor, body, new Date()));
}
export async function updateWeeklyReview(req: Request, res: Response) {
  const actor = spendingMember(req, res);
  const { body, params } = await zParse(reviewCommand, req);
  const now = new Date();
  try {
    return res.json(await decideWeek(actor, params.ref, body, now));
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    return res.status(409).json({ code: 'conflict', current: await listWeeks(actor, now) });
  }
}
