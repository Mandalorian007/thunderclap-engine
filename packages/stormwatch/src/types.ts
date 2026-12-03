/** The hub's wire types (stormwatch docs/game-events.md, v1). */

/** A reward the hub's rules granted. */
export interface Grant {
  readonly grant_id: string;
  readonly game_id: string;
  readonly rule_id: string;
  readonly kind: 'xp' | 'item' | 'achievement';
  /** Wardrobe catalog id, for kind `item`. */
  readonly item_id?: string;
  /** For kind `xp`. */
  readonly amount?: number;
  /** Shown in game toasts and by the bot. */
  readonly title: string;
  readonly at: number;
  /** False while owned by an unlinked player id ("sign in to claim"). */
  readonly claimed: boolean;
}

/** A linked Discord account. */
export interface StormwatchAccount {
  readonly id: string;
  readonly name: string;
  readonly avatar: string | null;
}

/** `GET /v1/me`. */
export interface StormwatchMe {
  readonly account: StormwatchAccount;
  /** In the home Discord server. */
  readonly member: boolean;
  readonly wardrobe: readonly Grant[];
  readonly xp?: number;
  readonly level?: number;
  /** XP earned in games, kept apart from server XP (never feeds `level`). */
  readonly game_xp?: number;
}

/** A stored sign-in: the hub's session token and what it says about itself. */
export interface StormwatchSession {
  /** Sent as `Authorization: Bearer <token>`. */
  readonly token: string;
  /** The account id (`acc`). */
  readonly accountId: string | null;
  /** The player id it was issued to (`pid`). */
  readonly playerId: string | null;
  /** The game it was issued for (`gid`). */
  readonly gameId: string | null;
  /** Expiry, unix ms, or null when the token does not say. */
  readonly expiresAt: number | null;
}
