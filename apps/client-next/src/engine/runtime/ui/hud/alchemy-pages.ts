/*
===========================================================================

alchemy-pages.ts - the later client's own pages of the Alchemy window

Port-only, not native to v1.150: the Socket page (#3911, socket-page.ts) and
the Upgrade page (#4574, awaken-page.ts), each there only on a shard that runs
it. This owner keeps which of them is open and hands it the window's items and
presses; ui.ts keeps the original pages.

===========================================================================
*/
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { ItemProcessCommand } from "@/engine/contracts/item-process";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { createAwakenPage } from "./awaken-page";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";
import { createSocketPage } from "./socket-page";

const TAB_PREFIX = "alchemy-tab:";
const SOCKET_PREFIX = "alchemy-socket";
const UPGRADE_PREFIX = "alchemy-upgrade";
const SOCKET_TAB = { key: "socket", id: TAB_PREFIX + "socket", label: "UIIT_CTL_SOCKET_TAP_TITLE" } as const;
const UPGRADE_TAB = { key: "upgrade", id: TAB_PREFIX + "upgrade", label: "UIIT_STT_UPGRADE_UPGRADE" } as const;

type PageKey = "socket" | "upgrade";
type Game = GameplayState | null | undefined;

/*
================
AlchemyPageInput

Paint draws the item slots from the shared slot state; nowMs is the
simulation clock a request was stamped with.
================
*/
export interface AlchemyPageInput {
	readonly px: number;
	readonly py: number;
	readonly nowMs: number;
	readonly inventory: readonly InventoryItem[];
	readonly copy: ( key: string ) => string;
	readonly paint: Pick<ItemCellPaint, "nativeItem">;
	readonly itemSlots: HudItemSlotContext;
	readonly iconPath: ( icon: string | undefined ) => string | null;
}

/*
================
AlchemyPagePress

What a press did: a command to send, a line to print, or neither.
================
*/
export interface AlchemyPagePress {
	readonly command?: ItemProcessCommand;
	readonly refusal?: string;
}

/*
================
createAlchemyPages
================
*/
export function createAlchemyPages() {
	const sockets = createSocketPage(), upgrade = createAwakenPage();
	let chosen: PageKey | null = null;

	/*
	================
	shown

	Never a page the shard does not run.
	================
	*/
	function shown( game: Game ): PageKey | null {
		if ( chosen === "socket" && game?.socketAlchemy ) return "socket";
		return chosen === "upgrade" && game?.awakenStones ? "upgrade" : null;
	}

	/*
	================
	choose

	The tab pressed, or null for one of the original pages.
	================
	*/
	function choose( id: string | null ) {
		sockets.reset();
		upgrade.reset();
		chosen = id === SOCKET_TAB.id ? "socket" : id === UPGRADE_TAB.id ? "upgrade" : null;
	}

	return {
		shown,
		choose,
		/*
		================
		isTab
		================
		*/
		isTab: ( id: string ): boolean => id === SOCKET_TAB.id || id === UPGRADE_TAB.id,
		/*
		================
		owns
		================
		*/
		owns: ( id: string ): boolean => id.startsWith( SOCKET_PREFIX ) || id.startsWith( UPGRADE_PREFIX ),
		/*
		================
		tabs
		================
		*/
		tabs( game: Game ) {
			return [ ...(game?.socketAlchemy ? [ SOCKET_TAB ] : []), ...(game?.awakenStones ? [ UPGRADE_TAB ] : []) ];
		},
		/*
		================
		waiting

		A request runs, so its bar moves.
		================
		*/
		waiting: ( game: Game ): boolean => !!(game?.socketAlchemy?.pending || game?.awakenStones?.pending),
		/*
		================
		finishedLine
		================
		*/
		finishedLine: ( game: Game, copy: ( key: string ) => string ): string | null =>
			sockets.finishedLine( game?.socketAlchemy, copy ),
		/*
		================
		give

		A bag item dropped or clicked onto the open page.
		================
		*/
		give( item: InventoryItem, game: GameplayState ): AlchemyPagePress {
			if ( shown( game ) === "socket" ) return sockets.give( item, game.inventory, game.socketAlchemy! );
			return game.awakenStones ? upgrade.give( item, game.inventory, game.awakenStones ) : {};
		},
		/*
		================
		press
		================
		*/
		press( id: string, game: Game ): AlchemyPagePress | null {
			const page = shown( game );
			if ( !game || !page ) return null;
			if ( page === "socket" ) return sockets.press( id, game.inventory, game.socketAlchemy! );
			return upgrade.press( id, game.inventory, game.awakenStones! );
		},
		/*
		================
		draw
		================
		*/
		draw( frame: UiAuthoredFrame, input: AlchemyPageInput, game: Game ) {
			const page = shown( game );
			if ( page === "socket" ) sockets.draw( frame, input, game!.socketAlchemy! );
			if ( page === "upgrade" ) upgrade.draw( frame, input, game!.awakenStones! );
		}
	};
}
