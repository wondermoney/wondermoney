export type BuildIdentity = Readonly<{
  /** The release version (`1.2.0`), or `dev` for an unstamped build. */
  version: string
  /** The commit the build was made from (the server sends all 40 characters), or null when unknown. */
  commit: string | null
}>

export type AppVersion = Readonly<{
  version: string
  buildNumber: string | null
  updateId: string | null
}>

export function formatAppVersion({ version, buildNumber }: AppVersion): string {
  return buildNumber ? `${version} (${buildNumber})` : version
}

/** `1.2.0 (abc1234)`, with the commit shortened, or just the version when it is unknown. */
export function formatBuild({ version, commit }: BuildIdentity): string {
  return commit ? `${version} (${commit.slice(0, 7)})` : version
}

/**
 * One line for a bug report: the app's version, then the connected server's version and
 * commit. Unknown values are said to be unknown rather than left out, so a missing server
 * version is not mistaken for a matching one.
 */
export function formatVersionInfo({
  app,
  server,
}: {
  app: AppVersion | null
  server: BuildIdentity | null
}): string {
  const version = app ? formatAppVersion(app) : 'unknown'
  const update = app?.updateId ? `, update ${app.updateId}` : ''
  return `WonderMoney app ${version}${update}, server ${server ? formatBuild(server) : 'unknown'}`
}
