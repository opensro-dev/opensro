/*
===========================================================================

job-gear-bag.ts - the worn job gear

Port-only, later-native (v1.696), SRO_JOB_EQUIPMENT (#4575). Owns the worn
pieces of a hunter's or thief's gear and reads the server's two moves between
them and the bag. inventory.ts owns the bag and the one pending request.

The entry names the pieces while the server has the gear switched on or the
character still wears some; without that there is no such bag to show.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import {
	JOB_GEAR_MOVE_OFF,
	JOB_GEAR_MOVE_ON,
	JOB_GEAR_SLOTS,
	jobGearFits
} from "@/engine/foundation/gameplay/job-gear";

// The answer: 1, the movement byte, both places, a 16-bit count of 1, and no
// further moves.
const ANSWER_BYTES = 7;
const ANSWER_SOURCE = 2;
const ANSWER_DESTINATION = 3;
const ANSWER_REST = [ 1, 0, 0 ] as const;

type Rows = Map<number, InventoryItem>;

/*
================
JobGearMove

One move: put on from the bag, or taken off into it.
================
*/
export interface JobGearMove {
	readonly on: boolean;
	readonly source: number;
	readonly destination: number;
}

/*
================
BagPlaces

The slots of the bag that are no equipment: from first, up to end.
================
*/
export interface BagPlaces {
	readonly first: number;
	readonly end: number;
}

/*
================
PendingMove

What inventory.ts keeps of the request that waits for its answer.
================
*/
interface PendingMove {
	readonly movementType?: number;
	readonly source: number;
	readonly destination?: number;
}

/*
================
isJobGearAnswer
================
*/
export function isJobGearAnswer( payload: Uint8Array ): boolean {
	return payload[1] === JOB_GEAR_MOVE_ON || payload[1] === JOB_GEAR_MOVE_OFF;
}

/*
================
readAnswer

The move the server made, or null when the bytes are not the answer to asked.
It alone picks the place in the bag of a piece taken off.
================
*/
function readAnswer( payload: Uint8Array, asked: PendingMove ): JobGearMove | null {
	const on = payload[1] === JOB_GEAR_MOVE_ON;
	const source = payload[ANSWER_SOURCE]!, destination = payload[ANSWER_DESTINATION]!;
	const answered = payload.length === ANSWER_BYTES && asked.movementType === payload[1] && asked.source === source &&
		(!on || asked.destination === destination) &&
		ANSWER_REST.every( ( value, i ) => payload[ANSWER_DESTINATION + 1 + i] === value );
	return answered ? { on, source, destination } : null;
}

/*
================
createJobGearBag
================
*/
export function createJobGearBag() {
	let worn: Rows | null = null, off = false;

	/*
	================
	moved

	Both bags after a move, or null when it cannot be made. A piece put on
	changes places with the one it replaces.
	================
	*/
	function moved( { on, source, destination }: JobGearMove, bag: ReadonlyMap<number, InventoryItem>, at: BagPlaces ) {
		const nextBag = new Map( bag ), nextWorn = new Map( worn ?? [] );
		const from = on ? nextBag : nextWorn, to = on ? nextWorn : nextBag;
		const item = from.get( source ), replaced = to.get( destination );
		const bagSlot = on ? source : destination, wornSlot = on ? destination : source;
		if (
			!worn || !item || on && off || !jobGearFits( item.typeFlags, wornSlot ) || !on && replaced ||
			bagSlot < at.first || bagSlot >= at.end
		) return null;
		from.delete( source );
		to.set( destination, { ...item, slot: destination } );
		if ( replaced ) from.set( source, { ...replaced, slot: source } );
		return { bag: nextBag, worn: nextWorn, item };
	}

	return {
		/*
		================
		bootstrap

		rows is absent on a server without the gear. With only the switch off
		(removalOnly) it holds what is left to take off.
		================
		*/
		bootstrap( rows: readonly InventoryItem[] | undefined, removalOnly = false ) {
			const next: Rows = new Map( (rows ?? []).map( row => [ row.slot, row ] ) );
			if ( rows && next.size !== rows.length ) throw Error( "Duplicate job gear slot" );
			if ( rows?.some( row => row.slot >= JOB_GEAR_SLOTS || !jobGearFits( row.typeFlags, row.slot ) ) ) {
				throw Error( "Invalid job gear item" );
			}
			worn = rows ? next : null;
			off = removalOnly;
		},
		/*
		================
		request

		The body that asks for move.
		================
		*/
		request( move: JobGearMove, bag: ReadonlyMap<number, InventoryItem>, at: BagPlaces ): Uint8Array {
			if ( !moved( move, bag, at ) ) throw Error( "Invalid job gear transfer" );
			return Uint8Array.of( move.on ? JOB_GEAR_MOVE_ON : JOB_GEAR_MOVE_OFF, move.source, move.destination );
		},
		/*
		================
		answer

		Takes the server's answer to asked. Returns the bag after it and the
		piece that moved; an answer to nothing asked changes nothing.
		================
		*/
		answer(
			payload: Uint8Array,
			asked: PendingMove | null,
			bag: ReadonlyMap<number, InventoryItem>,
			at: BagPlaces
		) {
			const move = asked && readAnswer( payload, asked ), next = move && moved( move, bag, at );
			if ( !next ) throw Error( "Unmatched job gear transfer result" );
			worn = next.worn;
			return { bag: next.bag, item: next.item };
		},
		/*
		================
		rows

		Absent too once the last piece is off with the switch off.
		================
		*/
		rows: (): readonly InventoryItem[] | undefined =>
			worn && (!off || worn.size) ? [ ...worn.values() ] : undefined,
		/*
		================
		removalOnly
		================
		*/
		removalOnly: () => off,
		/*
		================
		reset
		================
		*/
		reset() {
			worn = null;
			off = false;
		}
	};
}
