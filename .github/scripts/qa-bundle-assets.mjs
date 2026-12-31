// Metro resolves assets from imports. A JS-only change can add a font or
// image from a dependency without changing the native build key.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function resourceDigest(root, bundle) {
  const hash = createHash('sha256')
  let bytecode = false

  function visit(dir) {
    for (const name of readdirSync(join(root, dir)).sort()) {
      const path = join(dir, name)
      const source = join(root, path)
      const entry = lstatSync(source)
      if (entry.isDirectory()) {
        visit(path)
        continue
      }
      if (!entry.isFile()) throw Error('Unexpected non-file in Expo export')
      const bytes = readFileSync(source)
      if (path === bundle) {
        // Include the Hermes magic and bytecode version, never the JS itself.
        if (bytes.length <= 12 || bytes.subarray(0, 8).toString('hex') !== 'c61fbc03c103191f')
          throw Error('Expected Hermes bytecode from Expo')
        hash.update(bytes.subarray(0, 12))
        bytecode = true
      } else {
        hash.update(path).update('\0').update(createHash('sha256').update(bytes).digest())
      }
    }
  }
  visit('')
  if (!bytecode) throw Error('Missing Expo bundle')
  return hash.digest('hex')
}

if (import.meta.main) console.log(resourceDigest(...process.argv.slice(2)))
