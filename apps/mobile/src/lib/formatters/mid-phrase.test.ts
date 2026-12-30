import { midPhrase } from './mid-phrase'

it.each([
  ['Year to Date', 'en', 'year to date'],
  ['Tous les 15 jours', 'fr', 'tous les 15 jours'],
  ['A cada duas semanas', 'pt-PT', 'a cada duas semanas'],
  ['Alle zwei Wochen', 'de', 'alle zwei Wochen'],
  ['Zweimal im Jahr', 'de-AT', 'zweimal im Jahr'],
  ['14-mal im Jahr', 'de', '14-mal im Jahr'],
  ['', 'de', ''],
])('reads %p inside a phrase in %s as %p', (label, locale, expected) => {
  expect(midPhrase(label, locale)).toBe(expected)
})
