// A disposable native build calls this before expo-router/entry. Use only a
// previously recorded visit from the same server. Never inject a login or
// alter the scope, weekly claim or review logic in the app.
module.exports = function prepareVisit(store, { mode, origin, fixture }, now = Date.now()) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(origin)
  if (mode !== 'local' || !match || Number(match[1]) < 1024 || Number(match[1]) > 65535)
    throw Error('Visit setup requires a local loopback test build')
  if (fixture !== 'returning' && fixture !== 'weekly') throw Error('Expected returning or weekly')

  const key = 'wondermoney.review.visit'
  const done = 'wondermoney.qa.visit.prepared'
  const raw = store.getItem(key)
  if (!raw || store.getItem(done)) return
  const visit = JSON.parse(raw)
  if (
    typeof visit?.scope !== 'string' ||
    !visit.scope.startsWith(origin + '/') ||
    !/^[a-f0-9]{64}$/.test(visit.scope.slice(origin.length + 1)) ||
    !Number.isSafeInteger(visit.at) ||
    visit.at <= 0 ||
    visit.at > now
  )
    throw Error('Expected an existing visit on this QA server')

  const age = fixture === 'returning' ? 31 * 86400000 : 60000
  store.setItem(key, JSON.stringify({ ...visit, at: now - age }))
  store.setItem('wondermoney.setup-checklist.dismissed-until', String(now + 14 * 86400000))
  store.setItem(done, fixture)
}
