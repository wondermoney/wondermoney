import type { ConfigurationSource } from '@config/configuration';

/**
 * Mobile push goes through the Expo push service (`services/push`), with no switch: the mobile app
 * registers a phone only once its person turns a push category on, and nothing is sent to a phone
 * that is not registered, so a server nobody opts in on never calls Expo.
 *
 * `EXPO_ACCESS_TOKEN` is sent as a bearer token on every push request, for an Expo project that
 * requires one ("enhanced security for push notifications"). Optional.
 */
export function expoAccessToken(env: ConfigurationSource = process.env): null | string {
  return env['EXPO_ACCESS_TOKEN']?.trim() || null;
}
