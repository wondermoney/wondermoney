import type { ExpoConfig } from 'expo/config'

import { foundationResources } from './index'

/** app.config.ts tells both systems the app's languages, and iOS the texts of its permission prompts. */
const languages = Object.keys(foundationResources).sort()
// eslint-disable-next-line @typescript-eslint/no-require-imports
const config = (require('../../../app.config') as { default: ExpoConfig }).default
const nativeText = config.locales as Record<string, { ios: Record<string, string> }>
const plugins = new Map(
  (config.plugins ?? []).map((plugin) => (
    Array.isArray(plugin) ? [plugin[0], plugin[1] as Record<string, unknown>] : [plugin, {}]
  )),
)

describe('native languages', () => {
  it('declares every language the app offers to both systems', () => {
    expect([...(plugins.get('expo-localization')?.supportedLocales as string[])].sort()).toEqual(languages)
  })

  it('has every permission text in every language', () => {
    expect(Object.keys(nativeText).sort()).toEqual(languages)

    for (const language of languages) {
      expect({ language, keys: Object.keys(nativeText[language].ios).sort() }).toEqual({
        language,
        keys: ['NSCameraUsageDescription', 'NSFaceIDUsageDescription', 'NSPhotoLibraryUsageDescription'],
      })
      for (const text of Object.values(nativeText[language].ios)) expect(text).toMatch(/WonderMoney.*\.$/)
    }
  })

  it('translates each text instead of repeating the English one', () => {
    for (const language of languages.filter((code) => code !== 'en')) {
      for (const [key, text] of Object.entries(nativeText[language].ios)) {
        expect(text).not.toBe(nativeText.en.ios[key])
      }
    }
  })

  it('gives the plugins the English texts, one camera text for the receipt and the pairing code', () => {
    const { NSCameraUsageDescription, NSFaceIDUsageDescription, NSPhotoLibraryUsageDescription } = nativeText.en.ios

    expect(plugins.get('expo-secure-store')?.faceIDPermission).toBe(NSFaceIDUsageDescription)
    expect(plugins.get('expo-local-authentication')?.faceIDPermission).toBe(NSFaceIDUsageDescription)
    expect(plugins.get('expo-image-picker')?.cameraPermission).toBe(NSCameraUsageDescription)
    expect(plugins.get('expo-camera')?.cameraPermission).toBe(NSCameraUsageDescription)
    expect(plugins.get('expo-image-picker')?.photosPermission).toBe(NSPhotoLibraryUsageDescription)
  })
})
