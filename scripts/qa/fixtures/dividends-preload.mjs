// Loaded into the API of the dividends fixture only, before any of its code. The API runs
// unchanged and calls EODHD as usual. The answer comes from this process, without a connection.
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
import { dividendProvider } from './dividends.mjs'

const provider = dividendProvider()
const refusal = () => Object.assign(Error('This QA stack reaches no other host'), { code: 'EACCES' })

const send = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin === 'https://eodhd.com') return provider(url)
  if (url.hostname !== '127.0.0.1') throw refusal()
  return send(input, init)
}

// Anything that connects without this fetch, or follows a redirect, needs an address first.
// The database and the web app are reached by theirs, so nothing here has a name to look up.
const { lookup } = dns
dns.lookup = (hostname, options, callback = options) =>
  hostname === '127.0.0.1' ? lookup(hostname, options, callback) : process.nextTick(callback, refusal())
dns.promises.lookup = async () => {
  throw refusal()
}
syncBuiltinESMExports()
