import type { ApiClient } from '@/lib/api/client'
import type { ReadEndpoint } from '@/lib/api/runtime-schema'

/** `/v1/net-worth?x=1` → `/v1/example/net-worth?x=1`: the example household answers everything under it. */
export function examplePath(path: string): string {
  return path.replace(/^\/v1\//, '/v1/example/')
}

/** All the example screens get to talk to the server with: there is no `write` to call. */
export type ExampleReader = Pick<ApiClient, 'read'>

/**
 * The person's own signed-in client, reading the example household instead of theirs. The app's own
 * endpoints (their path and schema) go through it unchanged, so an example screen cannot reach the
 * person's household by naming an endpoint.
 */
export function createExampleReader(client: ApiClient): ExampleReader {
  return { read: <Value>(endpoint: ReadEndpoint<Value>) => client.read({ ...endpoint, path: examplePath(endpoint.path) }) }
}
