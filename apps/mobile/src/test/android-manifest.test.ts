import type { ExpoConfig } from 'expo/config'
import type { AndroidConfig, ExportedConfigWithProps } from 'expo/config-plugins'

type Manifest = AndroidConfig.Manifest.AndroidManifest

// eslint-disable-next-line @typescript-eslint/no-require-imports
const config = (require('../../app.config') as { default: ExpoConfig }).default as ExportedConfigWithProps<Manifest>

/** What app.config.ts makes of an Android manifest whose main activity handles `configChanges` itself. */
async function configChangesAfter(configChanges?: string) {
  const activity = { $: { 'android:name': '.MainActivity', ...(configChanges === undefined ? {} : { 'android:configChanges': configChanges }) } }
  const modResults = { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication' }, activity: [activity] }] } } as unknown as Manifest
  const mod = config.mods?.android?.manifest
  if (!mod) throw new Error('app.config.ts changes no Android manifest')
  const result = await mod({ ...config, modResults, modRequest: { ...config.modRequest, platform: 'android', modName: 'manifest', introspect: true } })
  return result.modResults.manifest.application?.[0]?.activity?.[0]?.$['android:configChanges']?.split('|')
}

describe('the Android main activity', () => {
  it('stays open when the system’s text size changes, next to what Expo’s template handles', async () => {
    expect(await configChangesAfter('keyboard|orientation|uiMode')).toEqual(['keyboard', 'orientation', 'uiMode', 'fontScale'])
  })

  it('names the text size once, whatever the template says', async () => {
    expect(await configChangesAfter('fontScale|uiMode')).toEqual(['fontScale', 'uiMode'])
    expect(await configChangesAfter()).toEqual(['fontScale'])
  })

  it('still restarts for a new display size, which React Native doesn’t apply to text on the page', async () => {
    expect(await configChangesAfter('uiMode')).not.toContain('density')
  })
})
