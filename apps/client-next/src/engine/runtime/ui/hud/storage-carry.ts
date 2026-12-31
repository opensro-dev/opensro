/*
===========================================================================

storage-carry.ts - carried item lookup and private withdrawal confirmation

===========================================================================
*/
import type { UiView } from "@/engine/contracts/ui";
import { JOB_GEAR_CONTROL } from "@/engine/foundation/gameplay/job-gear";
import { STORAGE_MOVE_WITHDRAW, type StorageMove } from "@/engine/foundation/gameplay/storage-room";

const ACCEPT = "prize-claim-yes", DECLINE = "prize-claim-no";
interface Transfer {
	move: StorageMove;
	name: string;
	recipient: string;
	npc: number;
}

/*
================
carriedRow

The item row a carry shows, read from the container its source names.
================
*/
export function carriedRow(
	carried: { source: string; slot: number; worn?: boolean; },
	game: UiView["gameplay"] | undefined,
	cosGid: number,
	cubeSlot: number | null
) {
	if ( carried.source.startsWith( "shop-offer:" ) ) return game?.shop?.offers[carried.slot];
	if ( carried.source.startsWith( JOB_GEAR_CONTROL ) ) return game?.jobGear?.find( row => row.slot === carried.slot );
	if ( carried.source.startsWith( "arena-chest-item:" ) ) {
		return game?.arenaChest?.items.find( row => row.slot === carried.slot );
	}
	if ( carried.source.startsWith( "storage-slot:" ) ) {
		return game?.storage?.items.find( row => row.slot === carried.slot );
	}
	if ( carried.source.startsWith( "cos-slot:" ) ) {
		return game?.cosRecords?.find( r => r.gid === cosGid )?.inventory?.find( row => row.slot === carried.slot );
	}
	if ( carried.source.startsWith( "magic-cube-slot:" ) ) {
		const cube = cubeSlot === null ? undefined : game?.inventory.find( row => row.slot === cubeSlot );
		return cube?.linkedStorage?.rows.find( row => row.slot === carried.slot );
	}
	return (carried.worn ? game?.avatarInventory : game?.inventory)?.find( row => row.slot === carried.slot );
}

/*
================
currentTransfer

Dismiss on a room, item or character change before another click can confirm.
================
*/
function currentTransfer( ask: Transfer, next: UiView ) {
	const room = next.gameplay?.storage;
	return room?.phase === "open" && !room.guild && room.npc === ask.npc && !next.travel &&
		next.session?.phase === "world" && !!ask.recipient && next.session.character === ask.recipient &&
		!next.gameplay?.inventoryPending &&
		!next.gameplay?.inventory.some( item => item.slot === ask.move.destination ) &&
		room.items.some( item => item.slot === ask.move.source && item.prizeClaim === ask.move.prizeClaim );
}

/*
================
createPrizePrompt

A quick move and a drag share this decision. Only the server consumes the sale.
================
*/
export function createPrizePrompt() {
	let ask: Transfer | null = null;
	return {
		begin( move: StorageMove, view: UiView | null, warn: ( text: string ) => void ) {
			if ( move.type !== STORAGE_MOVE_WITHDRAW || move.prizeClaim ) return false;
			const game = view?.gameplay, room = game?.storage;
			const item = room?.items.find( row => row.slot === move.source );
			if ( !room || room.guild || !item?.prizeClaim ) return false;
			if ( ask ) return true;
			if ( game?.inventory.some( row => row.slot === move.destination ) ) {
				warn( "Choose an empty bag slot for a private transfer." );
				return true;
			}
			ask = {
				move: { ...move, prizeClaim: item.prizeClaim },
				name: (item.name ?? "Magic POP gear") + (item.plus ? " +" + item.plus : ""),
				recipient: view?.session?.character ?? "",
				npc: room.npc
			};
			return true;
		},
		handles: ( id: string ) => id === ACCEPT || id === DECLINE,
		confirmTransfer( id: string, view: UiView ) {
			const pending = ask;
			ask = null;
			return id === ACCEPT && pending && currentTransfer( pending, view ) ? pending.move : null;
		},
		cancel() {
			const had = !!ask;
			ask = null;
			return had;
		},
		refresh( view: UiView ) {
			if ( !ask || currentTransfer( ask, view ) ) return false;
			ask = null;
			return true;
		},
		question() {
			if ( !ask ) return null;
			return {
				title: "Private Magic POP transfer",
				lines: [
					ask.name,
					"Bind permanently to " + ask.recipient + "?",
					"This uses its only market sale.",
					"No gold changes hands."
				],
				yes: ACCEPT,
				no: DECLINE
			};
		}
	};
}
