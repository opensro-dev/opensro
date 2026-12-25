/*
===========================================================================

store-page.ts - the messages between the game and a shard's own store page

Port-only, custom (SRO_STORE_PAGE, off by default; docs/features/
SHARD_STORE.md). F10 then opens that page in a frame over the game in place of
the native mall. The page is another program: it gets the mall's list and the
player's balances as plain data, draws them as it likes, and asks the game to
buy or to try something on. Every rule of the mall stays here and on the
server.

===========================================================================
*/
import type { MallBadge, MallGender, MallSilkHistoryState, MallSilkList } from "./item-mall";
import type { UiTexture } from "./texture";
import type { UiRect } from "./ui";

export type StorePagePart = "hat" | "dress" | "attachment" | "flag" | "balloon";
export type StorePageAmmunition = "arrow" | "bolt";

/*
================
StorePageGood

One listing of the mall, its texts resolved. A good with two prices is two
listings with the same items. id names the listing at this price, name is the
key the history uses, and outcome says what a buyer may do with the good. part
is where an avatar is worn. worth is the usual Silk price of a good this
account may take once for nothing.
================
*/
export interface StorePageGood {
	readonly id: string;
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly icon: string | null;
	readonly category: string;
	readonly shelves: readonly string[];
	readonly silk: number;
	readonly bonus: number;
	readonly honor: number;
	readonly gold: number;
	readonly limit: number;
	readonly count: number;
	readonly days: number;
	readonly items: readonly number[];
	readonly gender?: MallGender;
	readonly part?: StorePagePart;
	readonly badge?: MallBadge;
	readonly outcome: string;
	readonly worth?: number;
}

/*
================
StorePageCategory
================
*/
export interface StorePageCategory {
	readonly key: string;
	readonly shelves: readonly { readonly id: string; readonly label: string; }[];
}

/*
================
StorePageReply

The answer of the shard's own program to one "call", passed on unread. order
rises with every answer.
================
*/
export interface StorePageReply {
	readonly order: number;
	readonly id: number;
	readonly error?: string;
	readonly body?: unknown;
}

/*
================
StorePageState

What the page is told. A changed field is a new value, and only changed fields
travel. balances is absent until the mall's list has arrived; bought counts the
finished purchases of this session; wearable holds the ids of goods that can be
tried on. clash names what cannot be seen together with the piece tried on last,
empty for something of the player's own. ammunition is what the character's
learned skills shoot, and gender its sex once the character is known.
================
*/
export interface StorePageState {
	readonly character: string;
	readonly gender?: MallGender;
	readonly balances?: { readonly silk: number; readonly bonus: number; readonly honor: number; };
	readonly categories: readonly StorePageCategory[];
	readonly goods: readonly StorePageGood[];
	readonly wearable: readonly string[];
	readonly wearing: boolean;
	readonly clash?: string;
	readonly ammunition: readonly StorePageAmmunition[];
	readonly problem: string;
	readonly busy: boolean;
	readonly bought: number;
	readonly history?: MallSilkHistoryState;
	readonly reply?: StorePageReply;
}

/*
================
StorePageView

What the UI hands the frame: the page's address, what to tell it, and the
pictures it asked for.
================
*/
export interface StorePageView {
	readonly url: string;
	readonly state: StorePageState;
	readonly icons: ReadonlyMap<string, UiTexture>;
	readonly iconRevision: number;
}

/*
================
StorePageAction

What the page asks for. stage is the hole it left for the mannequin, and turn
and zoom move that mannequin; pictures names the icons on screen; call is a
question to the shard's own program, as JSON text.
================
*/
export type StorePageAction =
	| { readonly kind: "ready" | "close" | "dismiss" | "take-off"; }
	| { readonly kind: "buy"; readonly good: string; readonly quantity: number; }
	| { readonly kind: "wear"; readonly good: string; }
	| { readonly kind: "history"; readonly list: MallSilkList; readonly period: number; }
	| { readonly kind: "call"; readonly id: number; readonly body: string; }
	| { readonly kind: "stage"; readonly rect: UiRect | null; }
	| { readonly kind: "turn" | "zoom"; readonly by: number; }
	| { readonly kind: "pictures"; readonly paths: readonly string[]; };

/*
================
StorePageMessage

What the game posts. cursor is a CSS cursor value, the game's own pointer.
================
*/
export type StorePageMessage =
	| { readonly kind: "open"; readonly cursor: string; }
	| { readonly kind: "state"; readonly changed: Partial<StorePageState>; }
	| {
		readonly kind: "pictures";
		readonly pictures: readonly { readonly path: string; readonly image: ImageData | ImageBitmap; }[];
	}
	| { readonly kind: "close"; };
