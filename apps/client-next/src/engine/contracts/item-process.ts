/*
===========================================================================

item-process.ts - the item process windows' commands and published state

Alchemy, Magic POP, the smith's avatar magic option grant and the player
exchange: the commands the UI sends the inventory owner and the window
state it publishes back.

===========================================================================
*/
import type { InventoryItem } from "./gameplay";

export type AlchemyMode = "reinforce" | "attribute" | "magic" | "compound" | "advanced" | "dissolve";
export type ItemProcessCommand =
	| { readonly kind: "alchemy-open"; }
	| { readonly kind: "alchemy-close"; }
	| { readonly kind: "alchemy-cancel"; }
	| {
		readonly kind: "alchemy-start";
		readonly mode: AlchemyMode;
		readonly slots: readonly number[];
		readonly quantity?: number;
	}
	| ({ readonly kind: "alchemy-socket"; } & SocketAlchemyRequest)
	| ({ readonly kind: "alchemy-awaken"; } & AwakenRequest)
	| { readonly kind: "gacha-open"; readonly gid: number; }
	| { readonly kind: "gacha-exchange"; readonly gid: number; }
	| { readonly kind: "gacha-close"; }
	| { readonly kind: "gacha-roll"; readonly entry: number; readonly slot: number; }
	| { readonly kind: "magic-option-open"; readonly gid: number; }
	| { readonly kind: "magic-option-close"; }
	| { readonly kind: "magic-option-take"; readonly slot: number; }
	| { readonly kind: "magic-option-grant"; readonly codename: string; };

/*
================
SocketAlchemyRequest

Port-only (#3911): one change of a bag item's socket. Stone is the stone's bag
slot, only for an insertion.
================
*/
export type SocketAlchemyAction = "insert" | "make" | "remove";
export interface SocketAlchemyRequest {
	readonly action: SocketAlchemyAction;
	readonly target: number;
	readonly index: number;
	readonly stone?: number;
	// UI to inventory worker only. Never encoded into a socket packet.
	readonly targetRevision?: number;
	readonly stoneRevision?: number;
}

/*
================
SocketAlchemyOutcome

The last finished request; stone is the one set or destroyed. Sequence tells a
new one from a republish.
================
*/
export interface SocketAlchemyOutcome {
	readonly sequence: number;
	readonly action: SocketAlchemyAction;
	readonly stone?: { readonly name: string; readonly level: number; };
}

/*
================
SocketAlchemyState
================
*/
export interface SocketAlchemyState {
	readonly pending: (SocketAlchemyRequest & { readonly startedAtMs: number; }) | null;
	readonly outcome?: SocketAlchemyOutcome;
}

/*
================
AwakenRequest

Port-only (#4574): one upgrade, by the bag slots of the equipment and the
stone. The revisions stay between the UI and the inventory worker.
================
*/
export interface AwakenRequest {
	readonly target: number;
	readonly stone: number;
	readonly targetRevision?: number;
	readonly stoneRevision?: number;
}

/*
================
AwakenState
================
*/
export interface AwakenState {
	readonly pending: { readonly target: number; readonly stone: number; readonly startedAtMs: number; } | null;
}

/*
================
AlchemyState
================
*/
export interface AlchemyState {
	// The last finished reinforcement, for the window's effect and chat
	// lines (alchemy-result.ts); sequence tells a new one from a republish.
	readonly outcome?: AlchemyOutcome;
	// The attribute the staged stone designates (625980 names its change
	// apart from an assimilated one): "NATTR_*" for an attribute stone,
	// "MATTR_*" for a magic stone, absent for anything else.
	readonly designated?: string;
	readonly locked?: boolean;
	readonly remaining?: number;
	readonly total?: number;
	readonly lockUntil?: number;
	readonly cancelled?: boolean;
	// When the held reinforcement's prepare effect started (62AFA0); absent
	// once the request is sent.
	readonly preparing?: number;
	// The server's port-only SRO_QUICK_FUSE rule (alchemy.ts quickFuse):
	// Fuse sends at once and the window never waits out its effects.
	readonly quick?: boolean;
	readonly visible: boolean;
	readonly pending: boolean;
	readonly mode: AlchemyMode;
	readonly flags: number;
	readonly error: number | null;
	readonly slot: number | null;
}

/*
================
AlchemyOutcome

One reinforcement's result as 62B0B0 reads it: the flag bits and the
item's enhancement level and durability before and after. A successful
magic or attribute stone also carries the item before and after, so the
window can say what the stone changed (alchemy-result.ts).
================
*/
export interface AlchemyOutcome {
	readonly sequence: number;
	readonly flags: number;
	readonly plus: number;
	readonly previousPlus: number;
	readonly durability: number;
	readonly previousDurability: number;
	readonly stone?: {
		readonly before: InventoryItem;
		readonly after: InventoryItem;
		// The used stone's designated attribute ("NATTR_*"/"MATTR_*"), so
		// the presenter can tell its change from an assimilated one.
		readonly designated?: string;
	};
}

/*
================
GachaState
================
*/
/*
================
GachaPrizeRow

One of the twelve lottery rows (gachaitemset set 1) with its reference icon.
================
*/
export interface GachaPrizeRow {
	readonly entry: number;
	readonly refObjId: number;
	readonly quantity: number;
	readonly nameSymbol: string;
	readonly icon?: string;
	// The plain presented instance the prize slot's hover help shows, once
	// the item reference has arrived (BUG-084).
	readonly item?: InventoryItem;
	// v1.696 Magic POP only (gacha-pool.ts): what the select window's
	// filter reads, once the item reference has arrived.
	readonly typeFlags?: number;
	readonly itemClass?: number;
	readonly minLevelCap?: number;
}

/*
================
GachaPoolView

The published v1.696 Magic POP pool's level cap and category tree. Present
only while the server publishes gachaPool; the window then opens on the
select window and pages its prizes.
================
*/
export interface GachaPoolView {
	readonly levelCap: number;
	readonly tree: readonly import("@/engine/foundation/gameplay/gacha-pool").GachaTreeRow[];
}

export interface GachaState {
	readonly visible: boolean;
	readonly phase: "closed" | "opening" | "idle" | "rolling" | "waiting" | "result";
	readonly npc: number;
	readonly slot: number | null;
	readonly entry: number;
	readonly started: number;
	// Port-only, custom: this roll is the quick one (gacha-window.ts gachaRollMs).
	readonly quick?: boolean;
	readonly result: "win" | "lose" | null;
	readonly reward?: { readonly refObjId: number; readonly quantity: number; };
	readonly error: number | null;
	readonly prizes?: readonly GachaPrizeRow[];
	readonly pool?: GachaPoolView;
}

/*
================
MagicOptionGrantState

The smith's grant window: visible once B338 locks 0x80000000; waiting
while a 0x361A is in flight. item is the bag slot dropped on the window;
parts are the options each avatar part takes
(foundation/gameplay/avatar-magic-option.ts).
================
*/
export interface MagicOptionGrantState {
	readonly visible: boolean;
	readonly phase: "closed" | "opening" | "idle" | "waiting";
	readonly npc: number;
	readonly item: number | null;
	readonly error: number | null;
	readonly parts: readonly import("@/engine/foundation/gameplay/avatar-magic-option").AvatarMagicOptionPart[];
}

/*
================
ExchangeOffer

One offer in the open player exchange (foundation/gameplay/exchange.ts),
by exchange slot; the bag slot only on the own side.
================
*/
export interface ExchangeOffer {
	readonly slot: number;
	readonly bagSlot?: number;
	readonly item: import("./gameplay").InventoryItem;
}

/*
================
ExchangeState
================
*/
export interface ExchangeState {
	readonly open: boolean;
	readonly partner: number;
	readonly own: readonly ExchangeOffer[];
	readonly theirs: readonly ExchangeOffer[];
	readonly ownGold: number;
	readonly theirGold: number;
	readonly ownLocked: boolean;
	readonly theirLocked: boolean;
	readonly approved: boolean;
	readonly requesting: boolean;
}
