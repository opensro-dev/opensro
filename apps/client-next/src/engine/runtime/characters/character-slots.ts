/*
===========================================================================

character-slots.ts - the presented actors as persistent slots (#6049 S3)

The renderer used to receive the whole presented list every frame and
validate and copy each actor again. Here every live gid keeps one slot
across frames, and the publication names only what changed: a slot is
dirty when its record is new (SLOT_RECORD), its clock entry differs
(SLOT_CLOCK) or it was born (SLOT_BORN). A republished actor whose clock
follows its line is clean (contracts/character.ts CharacterSlots).

The producer owns every object it publishes; the renderer clears
slot.changed after it ingests the slot. A freed index is reused only on a
later frame, never the frame it left.

===========================================================================
*/
import {
	type ActorClock,
	type ActorClocks,
	type CharacterActor,
	type CharacterSlot,
	type CharacterSlots,
	SLOT_BORN,
	SLOT_CLOCK,
	SLOT_RECORD
} from "@/engine/contracts/character";
import { lineTime } from "@/engine/foundation/animation/actor-clock";

// A slot's book row: its index and the frame stamp it was last published.
type SlotRow = { index: number; seen: number; };

/*
================
clockChanged

Whether this frame's entry differs from last frame's for the renderer: a
new line, layers, model animation or pose base, or a time its line does
not give bit for bit. Entries ping-pong, so fields compare, not objects.
================
*/
function clockChanged( next: ActorClock | undefined, prior: ActorClock | undefined, seconds: number ): boolean {
	if ( next === prior ) return false;
	if ( !next || !prior ) return true;
	if ( next.clock !== prior.clock || next.layers !== prior.layers ) return true;
	if ( next.modelAnimation !== prior.modelAnimation || next.base !== prior.base ) return true;
	if ( !next.clock ) return next.time !== prior.time;
	return next.time !== lineTime( next.clock, seconds );
}

/*
================
createCharacterSlots

The session's slot book. publish(actors, clocks, seconds) writes this
frame's slots and returns the publication; the arrays are reused, so a
publication is read before the next publish.
================
*/
export function createCharacterSlots() {
	const rows = new Map<number, SlotRow>();
	const slots: (CharacterSlot | undefined)[] = [];
	const holes: number[] = [];
	const dirty: number[] = [];
	const freed: number[] = [];
	const leaving: number[] = [];
	let order: number[] = [];
	let stamp = 0;
	const publication = { seconds: 0, slots, dirty, freed, order } as {
		seconds: number;
		slots: typeof slots;
		dirty: number[];
		freed: number[];
		order: number[];
	};

	/*
	================
	place

	The slot index of gid, born into a hole left before this frame or at
	the end.
	================
	*/
	function place( gid: number, actor: CharacterActor, clock: ActorClock | undefined ): number {
		const index = holes.length > 0 ? holes.pop()! : slots.length;
		slots[index] = { gid, actor, clock, changed: SLOT_BORN | SLOT_RECORD | SLOT_CLOCK };
		rows.set( gid, { index, seen: stamp } );
		return index;
	}

	/*
	================
	write

	One presented actor into its slot; returns its index.
	================
	*/
	function write( actor: CharacterActor, clocks: ActorClocks | undefined, seconds: number ): number {
		const clock = clocks?.get( actor );
		const row = rows.get( actor.gid );
		if ( !row ) {
			const index = place( actor.gid, actor, clock );
			dirty.push( index );
			return index;
		}
		if ( row.seen === stamp ) throw new Error( `Character identity violation: gid ${actor.gid} published twice` );
		row.seen = stamp;
		const slot = slots[row.index]!;
		let changed = slot.changed;
		if ( slot.actor !== actor ) changed |= SLOT_RECORD;
		if ( clockChanged( clock, slot.clock, seconds ) ) changed |= SLOT_CLOCK;
		(slot as { actor: CharacterActor; }).actor = actor;
		(slot as { clock: ActorClock | undefined; }).clock = clock;
		if ( changed !== 0 && slot.changed === 0 ) dirty.push( row.index );
		slot.changed = changed;
		return row.index;
	}

	/*
	================
	sweep

	Frees every slot whose gid was not published this frame. Its index
	becomes a hole only after the frame, so no index both leaves and is
	born in one publication.
	================
	*/
	function sweep() {
		leaving.length = 0;
		for ( const [gid, row] of rows ) {
			if ( row.seen === stamp ) continue;
			rows.delete( gid );
			slots[row.index] = undefined;
			freed.push( row.index );
			leaving.push( row.index );
		}
	}

	return {
		/*
		================
		publish
		================
		*/
		publish( actors: readonly CharacterActor[], clocks: ActorClocks | undefined, seconds: number ): CharacterSlots {
			stamp++;
			for ( let i = 0; i < freed.length; i++ ) holes.push( freed[i]! );
			dirty.length = 0;
			freed.length = 0;
			// Indices left uningested last frame stay dirty this frame.
			for ( let i = 0; i < slots.length; i++ ) if ( slots[i] && slots[i]!.changed !== 0 ) dirty.push( i );
			let same = actors.length === order.length;
			for ( let i = 0; i < actors.length; i++ ) {
				const index = write( actors[i]!, clocks, seconds );
				if ( same && order[i] !== index ) same = false;
			}
			sweep();
			if ( !same ) {
				order = new Array( actors.length );
				for ( let i = 0; i < actors.length; i++ ) order[i] = rows.get( actors[i]!.gid )!.index;
			}
			publication.seconds = seconds;
			publication.order = order;
			return publication;
		},
		/*
		================
		reset

		Forgets every slot: the next publication bears every live actor.
		================
		*/
		reset() {
			rows.clear();
			slots.length = 0;
			holes.length = 0;
			dirty.length = 0;
			freed.length = 0;
			order = [];
		}
	};
}
