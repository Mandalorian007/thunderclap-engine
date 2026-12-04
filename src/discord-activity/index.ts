/**
 * `@thunderclap-engine/engine/discord-activity` (E-047): the host for a game running as a Discord
 * Activity. The game makes the Embedded App SDK instance and passes it to
 * `createDiscordActivityHost`; the engine has no runtime dependency on the SDK. A leaf entry:
 * nothing else in the engine imports it.
 */
export {
  createDiscordActivityHost,
  type DiscordActivity,
  type DiscordActivityHost,
  type DiscordActivityHostOptions,
  type DiscordActivitySdk,
  type DiscordAuthorizeOptions,
  type DiscordLayout,
  type HardwareAccelerationAnswer,
  inDiscordActivity,
} from './host';
