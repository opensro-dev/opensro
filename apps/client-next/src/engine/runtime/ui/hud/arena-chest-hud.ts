/*
===========================================================================

arena-chest-hud.ts - the reward chest window's local state and clicks

Port-only, not native. The worker owns the chest the server sends
(foundation/gameplay/arena-chest.ts); this owns the page shown, the
question before the rest is thrown away, and the chest hidden because the
player went on to the next stage. arena-chest-window.ts draws it.

===========================================================================
*/

import type { GameplayCommand, GameplayState } from "@/engine/contracts/gameplay";
import type { ArenaChest } from "@/engine/foundation/gameplay/arena-chest";

export const ARENA_ITEM_PREFIX = "arena-chest-item:";
export const ARENA_PAGE_ITEMS = 32;
const SLOT_PREFIX = "slot:";
// The first bag slot after the worn gear, when the server named none.
const DEFAULT_BAG_START = 13;
// The decisions of an arena-decision command.
const TAKE_ALL = 1;
const NEXT_STAGE = 2;
const TAKE_ONE = 4;
const DISCARD_REST = 5;

type Send = ( command: Extract<GameplayCommand, { kind: "arena-decision" | "arena-dismiss"; }> ) => void;

/*
================
arenaChestPages
================
*/
export function arenaChestPages( chest: ArenaChest ): number {
	return Math.max( 1, Math.ceil( chest.items.length / ARENA_PAGE_ITEMS ) );
}

/*
================
createArenaChestHud
================
*/
export function createArenaChestHud() {
	let page = 0, pageKey = "", hiddenID = "", discardID = "";

	/*
	================
	discard

	The first click asks, the second throws the rest away.
	================
	*/
	function discard( chest: ArenaChest, send: Send ) {
		if ( chest.phase !== "claimable" ) return;
		const confirmed = discardID === chest.id;
		discardID = confirmed ? "" : chest.id;
		if ( confirmed ) send( { kind: "arena-decision", operation: DISCARD_REST, id: chest.id } );
	}

	return {
		/*
		================
		reconcile

		A closed or refused chest is shown again when it returns; the
		discard question lasts only while the chest can be claimed.
		================
		*/
		reconcile( chest: ArenaChest | undefined ) {
			if ( chest?.phase === "closed" || chest?.error ) hiddenID = "";
			if ( chest?.phase !== "claimable" ) discardID = "";
		},
		/*
		================
		visible
		================
		*/
		visible( chest: ArenaChest ): boolean {
			return chest.phase !== "closed" && chest.phase !== "countdown" && chest.id !== hiddenID;
		},
		/*
		================
		page

		The page to draw: the first one of a new chest or stage, and never
		past the last.
		================
		*/
		page( chest: ArenaChest ): number {
			const key = chest.id + ":" + chest.stage;
			if ( pageKey !== key ) page = 0;
			pageKey = key;
			page = Math.min( page, arenaChestPages( chest ) - 1 );
			return page;
		},
		/*
		================
		discarding
		================
		*/
		discarding( chest: ArenaChest ): boolean {
			return chest.phase === "claimable" && discardID === chest.id;
		},
		/*
		================
		activate

		Answers whether id was one of the window's own buttons.
		================
		*/
		activate( id: string, chest: ArenaChest | undefined, send: Send ): boolean {
			if ( id === "arena-close" ) {
				discardID = "";
				send( { kind: "arena-dismiss" } );
				return true;
			}
			if ( !chest ) return false;
			switch ( id ) {
				case "arena-prev":
					page = Math.max( 0, page - 1 );
					return true;
				case "arena-next":
					page = Math.min( arenaChestPages( chest ) - 1, page + 1 );
					return true;
				case "arena-discard":
					discard( chest, send );
					return true;
				case "arena-claim":
					discardID = "";
					send( { kind: "arena-decision", operation: TAKE_ALL, id: chest.id } );
					return true;
				case "arena-continue":
					discardID = "";
					hiddenID = chest.id;
					send( { kind: "arena-decision", operation: NEXT_STAGE, id: chest.id } );
					return true;
				default:
					return false;
			}
		},
		/*
		================
		drop

		A reward dragged onto the control targetID: over a bag slot it is
		taken there, anywhere else it stays in the chest.
		================
		*/
		drop( itemID: string, targetID: string, game: GameplayState | null | undefined, send: Send ) {
			discardID = "";
			const chest = game?.arenaChest;
			if ( chest?.phase !== "claimable" || game?.inventoryPending || !targetID.startsWith( SLOT_PREFIX ) ) return;
			const source = Number( itemID.slice( ARENA_ITEM_PREFIX.length ) );
			const destination = Number( targetID.slice( SLOT_PREFIX.length ) );
			if ( !Number.isInteger( destination ) ) return;
			if ( destination < (game?.equipmentSlotCount ?? DEFAULT_BAG_START) ) return;
			if ( !chest.items.some( item => item.slot === source ) ) return;
			send( { kind: "arena-decision", operation: TAKE_ONE, id: chest.id, source, destination } );
		}
	};
}

export type ArenaChestHud = ReturnType<typeof createArenaChestHud>;
