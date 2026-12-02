/**
 * `@thunderclap-engine/stormwatch`: the Stormwatch hub client. `stormwatchTransport` delivers
 * `@thunderclap-engine/engine/events` batches to `POST /v1/events`; `createStormwatch` adds the
 * Discord sign-in, the session and the hub reads. Nothing is fetched until the game calls it.
 */
export {
  createStormwatch,
  type DiscordSignInOptions,
  discordSignInUrl,
  readSessionToken,
  type SignInResult,
  type Stormwatch,
  type StormwatchOptions,
  type StormwatchPage,
  startDiscordSignIn,
} from './client';
export { type FetchLike, StormwatchError } from './http';
export { type StormwatchTransportOptions, stormwatchTransport } from './transport';
export type { Grant, StormwatchAccount, StormwatchMe, StormwatchSession } from './types';
