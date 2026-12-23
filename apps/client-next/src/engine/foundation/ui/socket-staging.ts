/*
===========================================================================

socket-staging.ts - what the Alchemy window's Socket page holds (#3911)

Port-only, not native to v1.150, behind the server's SRO_SOCKET_ALCHEMY. The
page holds one piece of equipment and one selected socket. A stone put in, and
the removal of a stone, are asked about first: both destroy a stone for good.
The server owns the rules (item/alchemy/socket.go); this only refuses what can
never become a request.

===========================================================================
*/
import type { InventoryItem, ItemSocket } from "@/engine/contracts/gameplay";
import type { SocketAlchemyOutcome, SocketAlchemyRequest } from "@/engine/contracts/item-process";
import { MAX_ITEM_SOCKETS } from "@/engine/foundation/gameplay/inventory-item";
import { isAlchemyEquipment } from "./alchemy-selection";

const FIRST_BAG_SLOT = 13;
// TID 3/3/11/8, without the cash bit.
const SOCKET_STONE_FLAGS = 0x45ec;
const TYPE_MASK = 0xfffe;
const NOT_SOCKET_STUFF = "UIIT_STT_SOCKETERR_ITS_NOT_SOCKET_STUFF";
const EQUIPMENT_FIRST = "UIIT_STT_SOCKET_HELP_SOCKET_DEFAULT";
const NO_EMPTY_SOCKET = "UIIT_STT_SOCKETERR_THERE_IS_NO_EMPTY_HOLE";
const NOTHING_TO_REMOVE = "UIIT_STT_SOCKETERR_THIS_HOLE_IS_EMPTY";
const STONE_SET_LINE = "UIIT_MSG_SOCKET_ALCHEMY_SUCCESS";
const STONE_REMOVED_LINE = "UIIT_MSG_SOCKET_DELETE_SUCCESS";

/*
================
SocketStaging

Ask is the question on screen; its insertion names the stone's bag slot.
================
*/
export interface SocketStaging {
	readonly target: number | null;
	readonly index: number;
	readonly ask:
		| { readonly action: "insert"; readonly target: InventoryItem; readonly stone: InventoryItem; }
		| { readonly action: "remove"; readonly target: InventoryItem; }
		| null;
}

export interface SocketStagingStep {
	readonly staging: SocketStaging;
	readonly refusal?: string;
}

export const EMPTY_SOCKET_STAGING = { target: null, index: 0, ask: null } as const;

/*
================
socketAt
================
*/
export function socketAt( item: InventoryItem | undefined, index: number ): ItemSocket | undefined {
	return item?.sockets?.find( socket => socket.index === index );
}

/*
================
emptySocket

The first socket that takes a stone, the selected one before any other.
================
*/
function emptySocket( item: InventoryItem | undefined, selected: number ): number | undefined {
	const empty = item?.sockets?.filter( socket => socket.stone === 0 ).map( socket => socket.index ) ?? [];
	return empty.includes( selected ) ? selected : empty[0];
}

/*
================
firstSocketToWorkOn

An empty socket, else the first place without one.
================
*/
function firstSocketToWorkOn( item: InventoryItem ): number {
	const places = Array.from( { length: MAX_ITEM_SOCKETS }, ( _, index ) => index );
	return emptySocket( item, 0 ) ?? places.find( index => !socketAt( item, index ) ) ?? 0;
}

/*
================
stageSocketItem

A bag item given to the page: equipment becomes the item worked on (given
again it is taken off), a stone asks to go into a socket.
================
*/
export function stageSocketItem(
	staging: SocketStaging,
	item: InventoryItem,
	target: InventoryItem | undefined
): SocketStagingStep {
	if ( item.slot < FIRST_BAG_SLOT ) return { staging, refusal: NOT_SOCKET_STUFF };
	if ( isAlchemyEquipment( item.typeFlags ) ) {
		return item.slot === staging.target ?
			{ staging: EMPTY_SOCKET_STAGING } :
			{ staging: { target: item.slot, index: firstSocketToWorkOn( item ), ask: null } };
	}
	if ( (item.typeFlags & TYPE_MASK) !== SOCKET_STONE_FLAGS ) return { staging, refusal: NOT_SOCKET_STUFF };
	if ( !target ) return { staging, refusal: EQUIPMENT_FIRST };
	const index = emptySocket( target, staging.index );
	if ( index === undefined ) return { staging, refusal: NO_EMPTY_SOCKET };
	return { staging: { ...staging, index, ask: { action: "insert", target, stone: item } } };
}

/*
================
askSocketRemoval
================
*/
export function askSocketRemoval( staging: SocketStaging, target: InventoryItem | undefined ): SocketStagingStep {
	if ( !target || !socketAt( target, staging.index )?.stone ) return { staging, refusal: NOTHING_TO_REMOVE };
	return { staging: { ...staging, ask: { action: "remove", target } } };
}

/*
================
answeredSocketRequest

The request an accepted question sends.
================
*/
export function answeredSocketRequest( staging: SocketStaging ): SocketAlchemyRequest | null {
	const { target, index, ask } = staging;
	if ( target === null || !ask ) return null;
	const targetRevision = ask.target.socketRevision;
	return ask.action === "insert" ?
		{
			action: "insert",
			target,
			index,
			targetRevision,
			stone: ask.stone.slot,
			stoneRevision: ask.stone.socketRevision
		} :
		{ action: "remove", target, index, targetRevision };
}

/*
================
heldSocketStaging

The staging after the bag changed: an item that left is taken off, and a
question whose stone left is withdrawn.
================
*/
export function heldSocketStaging( staging: SocketStaging, inventory: readonly InventoryItem[] ): SocketStaging {
	if ( staging.target === null ) return staging;
	const target = inventory.find( item => item.slot === staging.target );
	if ( !target || !isAlchemyEquipment( target.typeFlags ) ) return EMPTY_SOCKET_STAGING;
	const ask = staging.ask;
	if ( !ask ) return staging;
	const previous = socketAt( ask.target, staging.index ), current = socketAt( target, staging.index );
	const unchanged = sameRow( ask.target, target ) && previous?.stone === current?.stone &&
		previous?.level === current?.level;
	if ( !unchanged ) return { ...staging, ask: null };
	if ( ask.action === "remove" ) return staging;
	const stone = inventory.find( item => item.slot === ask.stone.slot );
	return stone && sameRow( ask.stone, stone ) ? staging : { ...staging, ask: null };
}

/*
================
sameRow

Worker snapshots clone objects. Compare the row revision and its item
reference instead of relying on JavaScript object identity.
================
*/
function sameRow( before: InventoryItem, after: InventoryItem ): boolean {
	return before.refObjId === after.refObjId && before.socketRevision === after.socketRevision;
}

/*
================
socketOutcomeLine

The chat line of a finished request; making a socket has none.
================
*/
export function socketOutcomeLine( outcome: SocketAlchemyOutcome, copy: ( key: string ) => string ): string | null {
	const stone = outcome.stone;
	if ( !stone ) return null;
	return copy( outcome.action === "insert" ? STONE_SET_LINE : STONE_REMOVED_LINE )
		.replace( "%s", () => stone.name )
		.replace( "%d", String( stone.level ) );
}
