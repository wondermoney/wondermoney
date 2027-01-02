import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

test('owner builds reject CI, invalid API ports and remote origins before running Expo', () => {
  for (const [args, extra] of [
    [['ios', '47392'], { CI: 'true' }],
    [['android', '3001'], { GITHUB_ACTIONS: 'true' }],
    [['android', '47392']],
    [['ios', '1023']],
    [['ios', '65536']],
    [['ios', 'https://example.test']],
    [['ios', '3001', 'unexpected']],
    [['web', '3001']],
    [[]],
  ]) {
    const result = spawnSync('/bin/bash', ['scripts/qa/owner-build.sh', ...args], {
      env: { PATH: '/nonexistent', ...extra },
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /^Run locally at the repository root/)
    assert.equal(result.stdout, '')
  }
})
