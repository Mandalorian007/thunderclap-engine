/**
 * What the Discord Activity harness publishes for e2e/discord-activity.spec.ts. The fake parent
 * (harness/discord-activity.html, standing in for the Discord client) exposes
 * `window.__harnessDiscord`; the Activity frame inside it (harness/discord-activity-frame.html,
 * the real `@discord/embedded-app-sdk` plus `createDiscordActivityHost`) exposes
 * `window.__harnessActivity`. Shared by the pages and the spec.
 */

/** A command the frame sent the fake parent, as it arrived. */
export interface ParentCommand {
  readonly cmd: string;
  readonly args: unknown;
  readonly evt?: string;
}

export interface HarnessDiscordState {
  /** The handshake the frame sent (opcode 0), once it arrived. */
  handshake: { v: number; client_id: string; frame_id: string } | null;
  /** Every command in arrival order (`CAPTURE_LOG` left out). */
  commands: ParentCommand[];
  /** Opcode 2 (close) payloads. */
  closes: { code: number; message?: string }[];
  /** The next `AUTHORIZE` is answered with Discord's "cancelled" error instead of a code. */
  declineAuthorize: boolean;
}

export interface HarnessDiscordApi {
  state: HarnessDiscordState;
  /** Dispatch `ACTIVITY_LAYOUT_MODE_UPDATE` (0 focused, 1 pip, 2 grid). */
  layout(mode: 0 | 1 | 2): void;
  declineNext(): void;
}

export interface HarnessActivityState {
  /** True once `createDiscordActivityHost` resolved. */
  ready: boolean;
  /** Set when it rejected. */
  error: string | null;
  kind: string;
  instanceId: string;
  platform: string;
  storageKind: string;
  layout: string;
  /** Every layout `onLayout` reported. */
  layouts: string[];
  /** Every `host.lifecycle` state change. */
  lifecycle: string[];
  /** What `sw.signInMethod()` answered. */
  method: string;
  /** Event types the in-page fake hub accepted on `/v1/events`, in order. */
  received: string[];
  /** Bodies the in-page fake hub got on `/v1/link/discord/code`. */
  linkBodies: Record<string, unknown>[];
  /** The last `signInWithActivity` result: `signed-in`, or `error:<code>`. */
  signIn: string | null;
  /** The last `openExternal` answer. */
  opened: string | null;
}

export interface HarnessActivityApi {
  state: HarnessActivityState;
}

declare global {
  interface Window {
    __harnessDiscord?: HarnessDiscordApi;
    __harnessActivity?: HarnessActivityApi;
  }
}
