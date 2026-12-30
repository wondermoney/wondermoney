import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

const usage = 'Usage: pnpm sentry:associate-build <eas-build-id> or pnpm sentry:associate-build --local <native-release> <git-sha>'
const buildIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const shaPattern = /^[0-9a-f]{40}$/i
// Sentry's native SDK reports <bundle identifier>@<app version>+<build number>.
const nativeReleasePattern = /^[\w.-]+@\d+(?:\.\d+){1,2}\+\d+(?:\.\d+)*$/

function buildMetadata(args) {
  if (args[0] === '--local' && args.length === 3) {
    return { release: args[1], commit: args[2] }
  }
  if (args.length !== 1 || !buildIdPattern.test(args[0])) throw new Error(usage)

  const build = JSON.parse(execFileSync('eas', ['build:view', args[0], '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }))
  if (build.status !== 'FINISHED' || build.buildProfile !== 'production' || build.distribution !== 'STORE') {
    throw new Error('Select a finished EAS build made with the production store profile.')
  }
  return {
    release: `${build.appIdentifier}@${build.appVersion}+${build.appBuildVersion}`,
    commit: build.gitCommitHash,
  }
}

try {
  const { release, commit } = buildMetadata(process.argv.slice(2))
  if (!nativeReleasePattern.test(release) || !shaPattern.test(commit)) {
    throw new Error('The build needs a native Sentry release and a full Git commit SHA.')
  }

  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (head !== commit.toLowerCase()) {
    throw new Error(`Use the checkout at the build's commit (${commit}) so Sentry reads the correct history.`)
  }
  if (!process.env.SENTRY_AUTH_TOKEN) throw new Error('Set SENTRY_AUTH_TOKEN in the release shell.')

  const require = createRequire(import.meta.url)
  const requireFromSentry = createRequire(require.resolve('@sentry/react-native/package.json'))
  const cli = requireFromSentry.resolve('@sentry/cli/bin/sentry-cli')
  const options = {
    stdio: 'inherit',
    env: {
      ...process.env,
      SENTRY_ORG: process.env.SENTRY_ORG || 'wonder-money',
      SENTRY_PROJECT: process.env.SENTRY_PROJECT || 'mobile',
    },
  }
  execFileSync(cli, ['releases', 'new', release], options)
  execFileSync(cli, ['releases', 'set-commits', '--local', '--ignore-missing', release], options)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
