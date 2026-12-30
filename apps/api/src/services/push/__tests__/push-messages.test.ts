import { describe, expect, it } from 'vitest';

import { type PushLanguage, renderWeekly } from '../push-messages';

/*
 * The apps' names for the review are `weeklySummary.title` in apps/web/messages/<locale>/home.json
 * and in the mobile resources. The weekly email has a name of its own.
 */
describe('weekly review reminder', () => {
  it.each<[PushLanguage, string]>([
    ['de', 'Ihr Wochencheck ist bereit.'],
    ['en', 'Your weekly review is ready.'],
    ['es', 'Tu revisión semanal está lista.'],
    ['fr', 'Votre bilan hebdomadaire est prêt.'],
    ['it', 'La tua revisione settimanale è pronta.'],
    ['pt', 'A tua revisão semanal está pronta.'],
  ])('names the review as the apps do in %s', (language, body) => {
    expect(renderWeekly('ref', language)).toEqual({ body, data: { url: '/weekly-review/ref' }, title: 'WonderMoney' });
  });
});
