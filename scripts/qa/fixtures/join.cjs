// Only a disposable QA build imports this before expo-router/entry. Hand
// the app the same in-memory token an incoming link would supply. The real
// join screen still validates the invite and waits for explicit confirmation.
module.exports = function prepareJoin({ File, Paths }, store, { mode, origin, platform }) {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(origin)?.[1]
  if (mode !== 'local' || !['ios', 'android'].includes(platform) || !port || +port < 1024 || +port > 65535)
    throw Error('Join setup requires a local loopback test build')
  const file = new File(Paths.cache, 'wm-qa-invite.json')
  if (!file.exists) return
  let invite
  try {
    invite = JSON.parse(file.textSync())
  } catch {
    throw Error('Invalid QA invitation')
  } finally {
    file.delete()
  }
  if (
    invite?.origin !== origin ||
    invite.platform !== platform ||
    typeof invite.token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(invite.token)
  )
    throw Error('Invalid QA invitation for this device or server')
  store.setJoinInviteToken(invite.token)
}
