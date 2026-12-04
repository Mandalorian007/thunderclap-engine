/**
 * `@thunderclap-engine/engine/stormwatch` (E-046): the Stormwatch hub client. `stormwatchTransport` delivers
 * `@thunderclap-engine/engine/events` batches to `POST /v1/events`; `createStormwatch` adds the
 * Discord sign-in (the web redirect, the browser sign-in for desktop, store-app and installed
 * builds, or the Discord Activity's `signInWithActivity`), the session and the hub reads. Nothing is fetched until the game calls it.
 */
export type { BrowserSignIn, SignInMethod } from './browser-signin';
export {
  type ActivityAuthorizer,
  type ActivitySignInOptions,
  createStormwatch,
  type DiscordSignInOptions,
  discordSignInUrl,
  type LinkWithCodeOptions,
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
