/**
 * `@thunderclap-engine/engine/stormwatch` (E-046): the Stormwatch hub client. `stormwatchTransport` delivers
 * `@thunderclap-engine/engine/events` batches to `POST /v1/events`; `createStormwatch` adds the
 * Discord sign-in (the web redirect, or the browser sign-in for desktop, store-app and installed
 * builds), the session and the hub reads. Nothing is fetched until the game calls it.
 */
export type { BrowserSignIn, SignInMethod } from './browser-signin';
export {
  createStormwatch,
  type DiscordSignInOptions,
  discordSignInUrl,
  readSessionToken,
  type SignInDocument,
  type SignInResult,
  type Stormwatch,
  type StormwatchOptions,
  type StormwatchPage,
  startDiscordSignIn,
} from './client';
export { type FetchLike, StormwatchError } from './http';
export { type StormwatchTransportOptions, stormwatchTransport } from './transport';
export type { Grant, StormwatchAccount, StormwatchMe, StormwatchSession } from './types';
