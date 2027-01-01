import { APP_ENVIRONMENTS } from '@/lib/env/env'
import en from '@/lib/i18n/resources/en.json'

import { getAppDisplayInfo } from './app-display-info'

describe('More app display information', () => {
  it('returns only approved public version and environment labels', () => {
    expect(getAppDisplayInfo({ version: '1.0.0', environment: 'local' })).toEqual({
      version: '1.0.0',
      environment: 'local',
    })
    expect(getAppDisplayInfo({ version: '2.4.1', environment: 'staging' })).toEqual({
      version: '2.4.1',
      environment: 'staging',
    })
  })

  it.each(APP_ENVIRONMENTS)('accepts %s, as env.ts does', (environment) => {
    expect(getAppDisplayInfo({ version: '1.0.30', environment })).toEqual({ version: '1.0.30', environment })
  })

  // Every language has the same keys: validateFoundationResources.
  it('has a name for every environment More shows: all but the store app\'s', () => {
    expect([...Object.keys(en.more.environments), 'production'].sort()).toEqual([...APP_ENVIRONMENTS].sort())
  })

  it.each([
    { version: undefined, environment: 'local' },
    { version: '1.0.0 secret', environment: 'local' },
    { version: '1.0.0', environment: 'preview' },
    { version: '1.0.0', environment: undefined },
    { version: 'https://api.example', environment: 'staging' },
  ])('rejects unavailable or unapproved display input', (input) => {
    expect(getAppDisplayInfo(input)).toBeNull()
  })
})
