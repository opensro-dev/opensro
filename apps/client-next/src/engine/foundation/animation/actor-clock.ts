/*
===========================================================================

actor-clock.ts - the one reader of a published actor's clocks

A steady actor is republished as the same frozen object while its other
fields hold; its clocks (time, layers, model animation) travel beside it in
the frame's ActorClocks (contracts/character.ts). Every reader of a
published actor's clocks asks here, so an entry is never missed; every
copy of a published actor is made here, so its entry travels with it.

An entry may name a base (contracts/character.ts ActorClock): the actor is
that base moved. A copy with other fields changed is not, so every copy
made here keeps the clocks and drops the base (ownClock).

===========================================================================
*/
import type { ActorClock, ActorClocks, CharacterActor, CharacterLayer, LayerClock } from "@/engine/contracts/character";
import { NO_CLOCK_END } from "./gpu-pose-layers";

// The frame's own table, written while the frame is presented. A new map
// each frame, never one cleared and refilled (state-index.ts).
export type FrameClocks = Map<CharacterActor, ActorClock>;
// A copy's changes never name a clock: the clock is the entry's.
type ActorChanges = Partial<Omit<CharacterActor, keyof ActorClock>>;
// How far (seconds) a frame's time may sit from its line's prediction and
// keep the line: float rounding between the producer's subtraction and the
// line's, never a real jump (a frame is ~1/240 s; a restart is a jump).
const LINE_SLACK = 1e-6;
// A line's rates: the time advances with the frame clock, or holds.
const LINE_RATE_RUNNING = 1;
const LINE_RATE_HELD = 0;

/*
================
ownClock

The entry's clocks without its base, for a copy whose other fields differ
from the base's. The entry itself when it names none.
================
*/
export function ownClock( clock: ActorClock ): ActorClock {
	if ( clock.base === undefined ) return clock;
	const { base: _base, ...own } = clock;
	return own;
}

/*
================
actorClock

The actor's clocks this frame: its entry when it has one, else its own.
================
*/
export function actorClock( actor: CharacterActor, clocks: ActorClocks | undefined ): ActorClock {
	return clocks?.get( actor ) ?? actor;
}

/*
================
carryClock

Republish an actor in a later table (the last frame's actor held while its
model loads): its entry, when it has one, comes with it.
================
*/
export function carryClock( actor: CharacterActor, from: ActorClocks, to: FrameClocks ) {
	const clock = from.get( actor );
	if ( clock ) to.set( actor, clock );
}

/*
================
republished

A frozen copy of a published actor with some of its other fields changed
(a fade's opacity, a rider's mount): it keeps the actor's clocks, so its
entry is copied to it.
================
*/
export function republished( actor: CharacterActor, changes: ActorChanges, clocks: FrameClocks ): CharacterActor {
	const copy = Object.freeze( { ...actor, ...changes } );
	const clock = clocks.get( actor );
	if ( clock ) clocks.set( copy, ownClock( clock ) );
	return copy;
}

export type Republisher = (
	actor: CharacterActor,
	changes: ActorChanges,
	clocks: FrameClocks
) => CharacterActor;

/*
================
sameChanges

Whether two change sets ask for the same copy: the same fields, each the
same value.
================
*/
function sameChanges( a: ActorChanges, b: ActorChanges ): boolean {
	const aKeys = Object.keys( a );
	if ( aKeys.length !== Object.keys( b ).length ) return false;
	return aKeys.every( key => Object.is( a[key as keyof ActorChanges], b[key as keyof ActorChanges] ) );
}

/*
================
createRepublisher

A presenter's republished copies, remembered: while an actor and the
changes asked of it hold, the same copy is published again (its clock
entry is written into each frame's table), so a held fade or hide is the
row's last source object and the renderer copies only its clocks. The
memory is the presenter's own (a WeakMap: an actor no longer published
takes its copy with it), never module state.
================
*/
export function createRepublisher(): Republisher {
	const copies = new WeakMap<CharacterActor, { changes: ActorChanges; copy: CharacterActor; }>();
	return ( actor, changes, clocks ) => {
		const held = copies.get( actor );
		if ( held && sameChanges( held.changes, changes ) ) {
			const clock = clocks.get( actor );
			if ( clock ) clocks.set( held.copy, ownClock( clock ) );
			return held.copy;
		}
		const copy = republished( actor, changes, clocks );
		copies.set( actor, { changes: { ...changes }, copy } );
		return copy;
	};
}

/*
================
validClockValue / validWeightValue

Whether a clock value may reach pose evaluation: the contract
animation-pose.ts readLayerRequest enforces (a finite, non-negative time;
a weight in 0..1). The same values actor-snapshots.ts holds published
actors to (#2407).
================
*/
function validClockValue( value: number ) {
	return Number.isFinite( value ) && value >= 0;
}
function validWeightValue( value: number ) {
	return Number.isFinite( value ) && value >= 0 && value <= 1;
}

/*
================
heldLayer

A query row's layer with any refused clock held to the values a layer
starts from (its birth time, full weight), as a first snapshot admission
holds them (actor-snapshots.ts copyLayers). The layer itself when it may
reach evaluation as it stands; its lane passes through, as there too.
================
*/
function heldLayer( layer: CharacterLayer ): CharacterLayer {
	if ( validClockValue( layer.time ) && validWeightValue( layer.weight ) ) return layer;
	return {
		...layer,
		time: validClockValue( layer.time ) ? layer.time : 0,
		weight: validWeightValue( layer.weight ) ? layer.weight : 1
	};
}

/*
================
clocked

The actor with its clocks written in, for a pose query: the renderer poses
the rows it is handed from their own fields. Only the rows a query walks
are resolved (actor-query-rows.ts), never a whole table.

A query row never reaches the snapshot hold (#2407), so an entry clock the
evaluator would refuse is held here instead: a refused time to the actor's
own clock, a refused layer time or weight as heldLayer holds them. A born
actor's own clock is its birth frame, which is what a matrix query at its
birth must pose (live 12-06 pose-layer-invalid on effect actors, whose
reports named no layers: the single clip's entry time reached evaluation
raw). Every entry that may reach evaluation is written in unchanged.
================
*/
export function clocked( actor: CharacterActor, clocks: ActorClocks | undefined ): CharacterActor {
	const clock = clocks?.get( actor );
	if ( !clock ) return actor;
	const own = ownClock( clock );
	const time = own.time !== undefined && !validClockValue( own.time ) ? actor.time : own.time;
	const layers = own.layers?.some( layer => !validClockValue( layer.time ) || !validWeightValue( layer.weight ) ) ?
		own.layers.map( heldLayer ) :
		own.layers;
	return time === own.time && layers === own.layers ? { ...actor, ...own } : { ...actor, ...own, time, layers };
}

/*
================
createTimeEntries

A presenter's persistent time-only clock entries, for actors it
republishes whose time is a function of the frame clock (effects,
emissions). entry(actor, time, now) publishes time and the line that
reproduces it: the line holds while it predicts each frame's time, and is
remade only at a jump (a start, a loop wrap, a release that freezes the
time), with rate 1 when the time moved with the clock and 0 when it held.
A held line is the root of the steady state: the GPU skeleton pass
samples the actor from the render clock and keeps its pose revision
(animation-pose.ts setClock), so a playing effect is not resampled,
re-uploaded or re-batched every frame (#6049 census: 40 of 62 published
actors a frame were effects republished with a bare time sample).

Two entries per actor are written in turn, so the entry in the most
recent table that holds the actor stays as published (last frame's table
is read during the next step: keepShown, carryClock, socket query rows).
A line is never written after it is made: the renderer keeps it by
reference. The book is the presenter's own (a WeakMap: an actor no longer
published takes its entries with it), never module state.
================
*/
export function createTimeEntries() {
	type Entry = { time: number; clock: LayerClock; };
	type Row = { pair: [Entry, Entry]; last: number; time: number; };
	const rows = new WeakMap<CharacterActor, Row>();
	return ( actor: CharacterActor, time: number, now: number ): ActorClock => {
		let row = rows.get( actor );
		if ( !row ) {
			const clock = timeLine( time, now, LINE_RATE_RUNNING );
			row = { pair: [ { time, clock }, { time, clock } ], last: 0, time };
			rows.set( actor, row );
			return row.pair[0];
		}
		const line = row.pair[row.last]!.clock;
		row.last ^= 1;
		const entry = row.pair[row.last]!;
		const kept = predicts( line, time, now );
		entry.clock = kept ? line : timeLine( time, now, lineRate( row, time ) );
		// A kept line's time is the line's own, bit for bit: the renderer
		// derives a clean slot's time from it (contracts CharacterSlots).
		entry.time = kept ? lineTime( line, now ) : time;
		row.time = time;
		return entry;
	};
}

/*
================
timeLine / predicts / lineRate

The line through time at now; whether a line predicts time at now; the
rate a new line takes: held when the time did not move since the row's
last frame, else running with the clock (a jump, a start or a loop wrap,
runs on; a guess that misses is remade the next frame).
================
*/
function timeLine( time: number, now: number, rate: number ): LayerClock {
	return { at: now, time, rate, weight: 1, weightRate: 0, end: NO_CLOCK_END };
}
function predicts( line: LayerClock, time: number, now: number ): boolean {
	return Math.abs( lineTime( line, now ) - time ) <= LINE_SLACK;
}

/*
================
lineTime

A line's time at seconds. The one formula both the producer and the
renderer use, so a clean slot's derived time equals the published one.
================
*/
export function lineTime( line: LayerClock, seconds: number ): number {
	return line.time + line.rate * (seconds - line.at);
}
function lineRate( row: { time: number; }, time: number ): number {
	return Math.abs( time - row.time ) <= LINE_SLACK ? LINE_RATE_HELD : LINE_RATE_RUNNING;
}
