import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = join(__dirname, '..', '..')

describe('safe area of a full-screen modal', () => {
  // A modal covers the top bar, so the screen's safe area, which leaves the top to it, is wrong there.
  it('is what every full-screen modal uses', () => {
    const wrong = readdirSync(src, { encoding: 'utf8', recursive: true })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
      .filter((file) => /<Modal\b[^>]*presentationStyle=[\s\S]*?>\s*<SafeAreaView\b/.test(readFileSync(join(src, file), 'utf8')))
    expect(wrong).toEqual([])
  })
})
