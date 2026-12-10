/*
===========================================================================

achievement-window.ts - the achievement snapshot a player receives

The later client's achievements (#6176), shipped on: the Title
window's Achievement tab asks (0x7FE0, empty body, sent when the tab
opens) and the server answers every achievement with the asker's
state and progress (0x3FE0); the server pushes the same snapshot after
an achievement completes, so an open page follows. The worker decodes
it into this shape (runtime/.../achievement-window/achievement-window.ts);
the gameplay snapshot carries the latest one and the HUD draws it.

The wire layout is the server's (internal/game/achievement wire.go);
a string is u16 length then UTF-8 bytes:

	u16 count, count x {
	  u32 id, u8 category, u8 state, u16 unlockLevel,
	  i64 startUnix, i64 endUnix, string name,
	  u8 conditions, conditions x {
	    u32 id, u8 kind, u32 detail, u32 required, u32 progress,
	    string label },
	  u8 rewards, rewards x { u32 titleId, string format } }

The server resolves only what the browser cannot (names, the
monster or item a condition names, the reward title's format); the
page prints the lines with the later client's own strings.

===========================================================================
*/

/*
================
AchievementState

The later client's states (iSRO-R _Achievement.State): locked below
the unlock level, in progress, completed, impossible (a kind this
world cannot produce).
================
*/
export const ACHIEVEMENT_LOCKED = 0;
export const ACHIEVEMENT_IN_PROGRESS = 1;
export const ACHIEVEMENT_COMPLETED = 2;
export const ACHIEVEMENT_IMPOSSIBLE = 3;

/*
================
AchievementCondition

One condition: its kind (UIIT_STT_ACHIEVE_TYPE_xx), the detail the
kind reads (a level, a monster or item id, a packed item type), what
it requires, the asker's progress, and the name its line prints.
================
*/
export interface AchievementCondition {
	readonly id: number;
	readonly kind: number;
	readonly detail: number;
	readonly required: number;
	readonly progress: number;
	readonly label: string;
}

/*
================
AchievementReward

One reward title: its id and its name-line format ("<Big Spender> %s").
================
*/
export interface AchievementReward {
	readonly titleId: number;
	readonly format: string;
}

/*
================
AchievementRow

One achievement as the page lists it; the window is Unix seconds.
================
*/
export interface AchievementRow {
	readonly id: number;
	readonly category: number;
	readonly state: number;
	readonly unlockLevel: number;
	readonly startUnix: number;
	readonly endUnix: number;
	readonly name: string;
	readonly conditions: readonly AchievementCondition[];
	readonly rewards: readonly AchievementReward[];
}

/*
================
AchievementWindowFeed

The latest snapshot and a revision that rises with every one, so the
HUD can tell a fresh state from the one it drew.
================
*/
export interface AchievementWindowFeed {
	readonly rows: readonly AchievementRow[];
	readonly revision: number;
}
