/*
===========================================================================

worn-gear.ts - the pages around the inventory's doll, and what is worn there

Owns which page is open: the equipment, the avatar pieces or the job gear.
Decides what putting a piece on or taking it off comes to, for the avatar
pieces and for the job gear (port-only, SRO_JOB_EQUIPMENT, #4575). ui.ts
finds the gesture and carries the outcome out; the ordinary equipment moves
like any bag item and is not handled here.

===========================================================================
*/
import type { GameplayCommand, GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import {
	AVATAR_STORAGE_SLOTS,
	avatarSocket,
	BALLOON_SLOT,
	BALLOON_SOCKET,
	isAvatarItem,
	isDormantSpirit,
	SPIRIT_SLOT,
	SPIRIT_SOCKET
} from "@/engine/foundation/gameplay/avatar-socket";
import { equipmentDropSlot } from "@/engine/foundation/gameplay/equipment-drop";
import { JOB_GEAR_CONTROL, jobGearPiece, jobGearSlot } from "@/engine/foundation/gameplay/job-gear";
import { nextWornPage, type WornPage } from "@/engine/foundation/ui/inventory-layout";

// The view's gameplay, absent outside the world.
type Game = GameplayState | null | undefined;

const AVATAR_CONTROL = "avatar:";
// The doll itself, which takes any piece dropped on it.
const DOLL_CONTROL = "equipment-drop-zone";
const SLOT_CONTROL = "slot:";
const DRESS_SOCKET = 2;
const ATTACHMENT_SOCKET = 3;
// The bag starts after the thirteen equipment slots.
const FIRST_BAG_SLOT = 13;

/*
================
WornAction

What a gesture comes to: a command for the server, a refusal's text symbol,
or the use of the bag item in slot.
================
*/
export type WornAction =
	| { readonly kind: "send"; readonly command: GameplayCommand; }
	| { readonly kind: "refuse"; readonly text: string; }
	| { readonly kind: "use"; readonly slot: number; };

/*
================
isWornControl
================
*/
export function isWornControl( id: string ): boolean {
	return id.startsWith( AVATAR_CONTROL ) || id.startsWith( JOB_GEAR_CONTROL );
}

/*
================
wornItem

The piece standing in a slot of the avatar or the job page.
================
*/
export function wornItem( id: string, game: Game ): InventoryItem | undefined {
	if ( id.startsWith( JOB_GEAR_CONTROL ) ) {
		return game?.jobGear?.find( row => row.slot === Number( id.slice( JOB_GEAR_CONTROL.length ) ) );
	}
	if ( !id.startsWith( AVATAR_CONTROL ) ) return undefined;
	const socket = Number( id.slice( AVATAR_CONTROL.length ) );
	return game?.avatarInventory?.find( row => avatarSocket( row.typeFlags ) === socket );
}

/*
================
isWearable

Whether an item goes to the avatar or the job page instead of the equipment.
Job gear does without the server's gear too: wear refuses it then, and it is
never used.
================
*/
export function isWearable( item: InventoryItem ): boolean {
	return isAvatarItem( item.typeFlags, item.codename ) || jobGearPiece( item.typeFlags ) !== null;
}

/*
================
takesWorn

Whether a drop of item on this control is the two pages' business. The
original takes a drop anywhere on the equipment window and finds the place
itself (CIFEquipment_DispatchItemDropAction, client 594980), so a piece
of theirs goes on from the doll and from any slot, and a piece of ordinary
equipment dropped on their slots is left to the equipment's own rule.
================
*/
export function takesWorn( id: string, item: InventoryItem | undefined ): boolean {
	if ( item && isWearable( item ) ) return isWornControl( id ) || id === DOLL_CONTROL || isEquipmentSlot( id );
	return isWornControl( id ) && (!item || equipmentDropSlot( item.typeFlags, [] ) === undefined);
}

/*
================
isEquipmentSlot
================
*/
function isEquipmentSlot( id: string ): boolean {
	return id.startsWith( SLOT_CONTROL ) && Number( id.slice( SLOT_CONTROL.length ) ) < FIRST_BAG_SLOT;
}

/*
================
avatarStorageSlot

Where a class of piece is stored. The Spirit has storage slot 4 to itself,
the balloon slot 5 (avatar-socket.ts, port-only).
================
*/
function avatarStorageSlot( socket: number, worn: readonly InventoryItem[] ): number | undefined {
	if ( socket === BALLOON_SOCKET ) return BALLOON_SLOT;
	if ( socket === SPIRIT_SOCKET ) return SPIRIT_SLOT;
	return Array.from( { length: AVATAR_STORAGE_SLOTS }, ( _, i ) => i )
		.find( i => !worn.some( row => row.slot === i ) );
}

/*
================
wearAvatar

An equip onto a class that is already worn is refused with the native
notice, never swapped and never silent: CIFEquipment_
DispatchItemDropAction @594980 checks the class slot control's occupied
byte and posts UIIT_MSG_STRGERR_EQUIPITEM as a system message. An
attachment (class 3) with no dress (class 2) worn is refused the same
way one branch down (594BC7, UIIT_STT_AVATAR_MAIL_ONLY_WEAR).
================
*/
function wearAvatar( item: InventoryItem, game: GameplayState ): WornAction | null {
	// Port-only (SRO_NASRUN, #4364): a Spirit arrives dormant and the
	// server wears only an awake one, so an equip gesture on a dormant
	// Spirit sends the use that wakes it (the v1.188 server's 3/1/14/1
	// use path); the next gesture wears it. Inference: the later
	// clients wake it the same way, by using it from the bag.
	if ( isDormantSpirit( item.typeFlags, item.durability ) ) return { kind: "use", slot: item.slot };
	const worn = game.avatarInventory ?? [], socket = avatarSocket( item.typeFlags );
	const wears = ( other: number ) => worn.some( row => avatarSocket( row.typeFlags ) === other );
	if ( wears( socket ) ) return { kind: "refuse", text: "UIIT_MSG_STRGERR_EQUIPITEM" };
	if ( socket === ATTACHMENT_SOCKET && !wears( DRESS_SOCKET ) ) {
		return { kind: "refuse", text: "UIIT_STT_AVATAR_MAIL_ONLY_WEAR" };
	}
	const destination = avatarStorageSlot( socket, worn );
	if ( destination === undefined ) return null;
	return { kind: "send", command: { kind: "avatar-move", equip: true, source: item.slot, destination } };
}

/*
================
wear

Puts on the bag item in slot: into the job gear slot it was dropped on when
it fits there, or into its own place. Null when it is not a piece of the two
pages, or the bag is busy. A piece of job gear changes places with the one it
replaces.
================
*/
export function wear( slot: number, game: Game, on?: string ): WornAction | null {
	const item = slot >= FIRST_BAG_SLOT ? game?.inventory.find( row => row.slot === slot ) : undefined;
	if ( !game || !item || game.inventoryPending || !isWearable( item ) ) return null;
	if ( isAvatarItem( item.typeFlags, item.codename ) ) return wearAvatar( item, game );
	if ( !game.jobGear || game.jobGearOff ) return { kind: "refuse", text: "UIIT_PORT_JOB_GEAR_OFF" };
	const asked = on?.startsWith( JOB_GEAR_CONTROL ) ? Number( on.slice( JOB_GEAR_CONTROL.length ) ) : undefined;
	const destination = jobGearSlot( item.typeFlags, game.jobGear, asked );
	if ( destination === null ) return null;
	return { kind: "send", command: { kind: "job-gear-move", on: true, source: slot, destination } };
}

/*
================
takeOff

Takes off the piece in a slot of the two pages, into the bag slot asked for
or the first free one. The server picks the place of a piece of job gear
itself, so for that an occupied slot is no refusal.
================
*/
export function takeOff( id: string, game: Game, asked?: number ): WornAction | null {
	const item = wornItem( id, game );
	if ( !game || !item || game.inventoryPending ) return null;
	const end = game.inventorySlotCount ?? FIRST_BAG_SLOT, job = id.startsWith( JOB_GEAR_CONTROL );
	const free = Array.from( { length: Math.max( 0, end - FIRST_BAG_SLOT ) }, ( _, i ) => i + FIRST_BAG_SLOT )
		.find( slot => !game.inventory.some( row => row.slot === slot ) );
	const destination = job ? free : asked ?? free;
	if ( destination === undefined || destination < FIRST_BAG_SLOT || destination >= end ) return null;
	return {
		kind: "send",
		command: job ?
			{ kind: "job-gear-move", on: false, source: item.slot, destination } :
			{ kind: "avatar-move", equip: false, source: item.slot, destination }
	};
}

/*
================
createWornGear
================
*/
export function createWornGear() {
	let open: WornPage = "equipment";

	/*
	================
	page

	The open page. The job page closes with the server's gear.
	================
	*/
	function page( game: Game ): WornPage {
		return open === "job" && !game?.jobGear ? "equipment" : open;
	}

	/*
	================
	next

	The page the button opens.
	================
	*/
	function next( game: Game ): WornPage {
		return nextWornPage( page( game ), !!game?.jobGear );
	}

	return {
		page,
		next,
		/*
		================
		turn
		================
		*/
		turn( game: Game ) {
			open = next( game );
		}
	};
}
