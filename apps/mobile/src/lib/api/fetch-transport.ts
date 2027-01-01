import { type HttpRequest, type HttpTransport, REQUEST_KEY_HEADER, TOTP_CODE_HEADER } from './client'

export type FetchTransportOptions = Readonly<{
  baseUrl: string
  fetchImpl?: typeof fetch
}>

const invalidBaseUrl = () => new Error('Invalid API base URL.')
const invalidEndpointPath = () => new Error('Invalid API endpoint path.')

const isPrivateIpv4 = (hostname: string): boolean => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname)
  if (!match) return false
  const octets = match.slice(1, 5).map((part) => Number(part))
  if (octets.some((octet) => octet > 255)) return false
  const [a, b] = octets
  // 127/8 loopback, 10/8 private, 172.16/12 private, 192.168/16 private, 169.254/16 link-local.
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
}

const isPrivateIpv6 = (hostname: string): boolean => {
  // `URL.hostname` keeps an IPv6 literal's brackets.
  const address = hostname.slice(1, -1)
  if (address === '::1') return true
  const [head] = address.split(':')
  const value = Number.parseInt(head ?? '', 16)
  if (!head || Number.isNaN(value)) return false
  // fc00::/7 unique-local, fe80::/10 link-local.
  return (value & 0xfe00) === 0xfc00 || (value & 0xffc0) === 0xfe80
}

/**
 * True for a hostname only the local network can answer for: loopback, an RFC 1918 or link-local
 * address, a unique-local or link-local IPv6 address, or a `localhost` name. Plain `http:` is
 * accepted there and nowhere else — over the internet it would send the session in the clear.
 */
export const isPrivateHttpHostname = (hostname: string): boolean => {
  const name = hostname.toLowerCase()
  if (name === 'localhost' || name.endsWith('.localhost')) return true
  return name.startsWith('[') ? isPrivateIpv6(name) : isPrivateIpv4(name)
}

const parseBaseUrl = (value: string): URL => {
  try {
    const url = new URL(value)
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:')
      || url.username !== ''
      || url.password !== ''
      || (url.pathname !== '' && url.pathname !== '/')
      || url.search !== ''
      || url.hash !== ''
    ) throw invalidBaseUrl()
    if (url.protocol === 'http:' && !isPrivateHttpHostname(url.hostname)) throw invalidBaseUrl()
    return url
  } catch {
    throw invalidBaseUrl()
  }
}

/** True when `value` is accepted by `createFetchTransport` (http/https origin, no path/credentials/query/hash). */
export const isValidApiBaseUrl = (value: string): boolean => {
  try {
    parseBaseUrl(value)
    return true
  } catch {
    return false
  }
}

const endpointUrl = (baseUrl: URL, path: unknown): URL => {
  if (typeof path !== 'string' || !path.startsWith('/v1/') || path.includes('#') || path.includes('\\')) {
    throw invalidEndpointPath()
  }

  try {
    const url = new URL(path, baseUrl)
    const decodedPathname = decodeURIComponent(url.pathname).replace(/\\/g, '/')
    if (
      url.origin !== baseUrl.origin
      || !url.pathname.startsWith('/v1/')
      || !decodedPathname.startsWith('/v1/')
      || decodedPathname.split('/').includes('..')
    ) throw invalidEndpointPath()
    return url
  } catch {
    throw invalidEndpointPath()
  }
}

const serializeBody = (body: unknown): string => {
  try {
    const serialized = JSON.stringify(body)
    if (serialized === undefined) throw new Error()
    return serialized
  } catch {
    throw new Error('Request body could not be serialized.')
  }
}

const parseResponseBody = async (
  response: Response,
  method: HttpRequest['method'],
  responseType: HttpRequest['responseType'],
): Promise<unknown> => {
  if (method === 'HEAD' || response.status === 204) return undefined

  const text = await response.text()
  if (responseType === 'text') return text
  if (text.length === 0) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** Hands a body to `onChunk` as it arrives. A character split between two chunks is held until it is whole. */
const readChunks = async (response: Response, onChunk: (text: string) => void): Promise<void> => {
  const reader = response.body?.getReader()
  if (!reader) {
    onChunk(await response.text())
    return
  }
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    const text = done ? decoder.decode() : decoder.decode(value, { stream: true })
    if (text.length > 0) onChunk(text)
    if (done) return
  }
}

export const createFetchTransport = ({
  baseUrl,
  fetchImpl = globalThis.fetch,
}: FetchTransportOptions): HttpTransport => {
  const validatedBaseUrl = parseBaseUrl(baseUrl)

  return {
    request: async (request) => {
      const url = endpointUrl(validatedBaseUrl, request.path)
      const headers: Record<string, string> = { Accept: 'application/json' }
      // Expo's fetch on Android asks for Brotli and its reader holds the text until the answer is
      // complete, so an answer read as it arrives is asked for uncompressed.
      if (request.onChunk) headers['Accept-Encoding'] = 'identity'
      // Left out rather than undefined for someone signed out (the check of an invite): the
      // native fetch refuses a request whose header has no value.
      if (request.headers.Authorization) headers.Authorization = request.headers.Authorization
      // The other headers a request may carry: a sensitive action's authenticator code, and a save's key.
      for (const name of [TOTP_CODE_HEADER, REQUEST_KEY_HEADER]) {
        const value = request.headers[name]
        if (value) headers[name] = value
      }
      const canHaveBody = request.method !== 'GET' && request.method !== 'HEAD'
      const rawBody = canHaveBody ? request.body : undefined
      // multipart/form-data uploads (currently only OCR receipt-scan) skip JSON serialization and
      // let fetch set its own boundary-bearing Content-Type; every other endpoint sends a plain
      // JSON-serializable body and is unaffected.
      const isFormData = rawBody instanceof FormData
      const body = rawBody === undefined ? undefined : isFormData ? rawBody : serializeBody(rawBody)
      if (body !== undefined && !isFormData) headers['Content-Type'] = 'application/json'

      const response = await fetchImpl(url.toString(), {
        method: request.method,
        headers,
        ...(body === undefined ? {} : { body }),
        signal: request.signal,
        credentials: 'omit',
        redirect: 'error',
      })

      if (request.onChunk && response.status >= 200 && response.status < 300) {
        await readChunks(response, request.onChunk)
        return { status: response.status, body: undefined }
      }

      return {
        status: response.status,
        body: await parseResponseBody(response, request.method, request.responseType),
      }
    },
  }
}
