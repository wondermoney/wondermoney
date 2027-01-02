import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
import { nativeJourneys } from './native-ci.mjs'

const steps = (journey) =>
  parse(readFileSync(`.atlas/modules/authentication/flows/${journey}.flow.yaml`, 'utf8')).steps

test('sign-in and recovery wait for the fresh signed-out app before opening a link', () => {
  const links = { 'sign-in': '/sign-in', 'native-recovery': '/forgot-password' }
  for (const [journey, path] of Object.entries(links)) {
    const [launch, destination] = steps(journey)
    assert.equal(launch.open, undefined)
    assert.equal(launch.capture, false)
    assert.equal(launch.screen, undefined)
    const wait = launch.do?.at(-1)?.wait
    assert.equal(wait?.for, 'Get started')
    assert.ok(wait.timeout > 5000 && wait.timeout <= 30000)
    assert.equal(destination.open, path)
  }
})

// Trazo checks arrival for five seconds. A slow cold launch needs a separate,
// bounded wait for the real destination before that check and the screenshot.
test('native smoke deep links wait for a landmark on their destination screen', () => {
  for (const journey of nativeJourneys) {
    for (const step of steps(journey).filter((step) => step.open)) {
      const wait = step.do?.at(-1)?.wait
      assert.ok(step.landmarks.includes(wait?.for), step.screen)
      assert.ok(wait.timeout > 5000 && wait.timeout <= 30000, step.screen)
    }
  }
})

test('registration waits for the email action after dismissing the security sheet', () => {
  const actions = steps('sign-up').find((step) => step.screen === 'sign-up').do
  const dismiss = actions.findIndex((action) => action.tap === 'Got it')
  const email = actions.findIndex((action) => action.tap === 'Continue with email')
  assert.ok(dismiss >= 0 && email > dismiss)
  assert.ok(actions.slice(dismiss + 1, email).some((action) => action.wait?.for === actions[email].tap))
})
