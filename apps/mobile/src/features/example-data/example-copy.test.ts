import { initMobileI18n } from '@/lib/i18n'

/** The same words as the web app's `exampleData`; a change is made in both. */
it.each([
  ['en', 'Look around with example data', 'Example data. None of this is yours.', 'Add my own data', 'Made-up household'],
  ['es', 'Echar un vistazo con datos de ejemplo', 'Datos de ejemplo. Nada de esto es tuyo.', 'Añadir mis datos', 'Hogar inventado'],
  ['it', "Dai un'occhiata con dati di esempio", 'Dati di esempio. Niente di questo è tuo.', 'Aggiungi i miei dati', 'Famiglia inventata'],
  ['fr', 'Découvrir avec des données d’exemple', 'Données d’exemple. Rien de tout cela n’est à vous.', 'Ajouter mes données', 'Foyer fictif'],
  ['de', 'Mit Beispieldaten umsehen', 'Beispieldaten. Nichts davon gehört Ihnen.', 'Eigene Daten hinzufügen', 'Fiktiver Haushalt'],
  ['pt-PT', 'Dar uma vista de olhos com dados de exemplo', 'Dados de exemplo. Nada disto é teu.', 'Adicionar os meus dados', 'Agregado inventado'],
] as const)('says it is example data in %s', async (locale, option, bar, action, household) => {
  const { t } = await initMobileI18n(locale)
  expect([t('exampleData.option'), t('exampleData.bar'), t('exampleData.action'), t('exampleData.household')]).toEqual([option, bar, action, household])
})
