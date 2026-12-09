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
import type { AnimationActivation } from "./animation-activation";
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
// How far (seconds) a published time may sit from its line and still be
// on it: the native key cursor advances whole milliseconds and carries the
// fraction (AE05D0), so it runs within one millisecond of its rate's line;
// the renderer reads a clean slot's time from the line, as Unreal's
// update-rate optimization interpolates a skipped tick (#6049 S4).
export const LINE_TOLERANCE = .001000001;
// A weight off its line by rounding only.
export const LINE_WEIGHT_SLACK = 1e-9;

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
		entry.time = kept ? lineSampleTime( line, now ) : time;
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

/*
================
lineSampleTime / lineWeight

A layer line's sampled time (held at zero before its start, clamped to
its end) and its weight (clamped to [0, 1]) at seconds: the values a
lined layer publishes, and the ones the GPU skeleton pass reads.
================
*/
export function lineSampleTime( line: LayerClock, seconds: number ): number {
	return Math.min( Math.max( 0, lineTime( line, seconds ) ), line.end );
}
export function lineWeight( line: LayerClock, seconds: number ): number {
	return Math.min( 1, Math.max( 0, line.weight + line.weightRate * (seconds - line.at) ) );
}
function lineRate( row: { time: number; }, time: number ): number {
	return Math.abs( time - row.time ) <= LINE_SLACK ? LINE_RATE_HELD : LINE_RATE_RUNNING;
}

/*
================
MontagePlay

One played layer as Unreal plays a montage (FAnimMontageInstance): from
started its time holds at zero for hold seconds, then runs at rate,
clamped to end; its weight blends in over blendIn, holds at one, and from
outAt blends out over blendOut (from the weight it had entered, so a play
stopped inside its blend-in fades from there).
================
*/
export interface MontagePlay {
	readonly started: number;
	readonly hold: number;
	readonly rate: number;
	readonly end: number;
	readonly blendIn: number;
	readonly outAt: number;
	readonly blendOut: number;
}

// A play's sections; its line changes only when the section does.
const SECTION_IN = 0;
const SECTION_HOLD = 1;
const SECTION_OUT = 2;

/*
================
playSection

A play without a blend-in has no entry section: it is held from the start.
================
*/
function playSection( play: MontagePlay, seconds: number ): number {
	if ( seconds >= play.outAt ) return SECTION_OUT;
	if ( play.blendIn <= 0 ) return SECTION_HOLD;
	return seconds < play.started + play.blendIn ? SECTION_IN : SECTION_HOLD;
}

/*
================
sectionLine

The line of a play's section, anchored where the section starts. The GPU
skeleton pass clamps a weight only the way it moves (skeletal-samples.ts),
so each section's weight starts inside [0, 1]: rising from zero, held at
one, falling from the weight entered.
================
*/
function sectionLine( play: MontagePlay, section: number ): LayerClock {
	const anchor = section === SECTION_IN ?
		play.started :
		section === SECTION_HOLD ?
		play.started + play.blendIn :
		play.outAt;
	const time = play.rate * (anchor - play.started - play.hold), end = play.end, rate = play.rate;
	if ( section === SECTION_IN ) {
		return { at: anchor, time, rate, weight: 0, weightRate: 1 / play.blendIn, end };
	}
	if ( section === SECTION_HOLD ) return { at: anchor, time, rate, weight: 1, weightRate: 0, end };
	const entered = play.blendIn > 0 ? Math.min( 1, Math.max( 0, play.outAt - play.started ) / play.blendIn ) : 1;
	if ( play.blendOut <= 0 ) return { at: anchor, time, rate, weight: 0, weightRate: 0, end };
	return { at: anchor, time, rate, weight: entered, weightRate: -entered / play.blendOut, end };
}

/*
================
samePlay
================
*/
function samePlay( a: MontagePlay, b: MontagePlay ): boolean {
	return a.started === b.started && a.hold === b.hold && a.rate === b.rate && a.end === b.end &&
		a.blendIn === b.blendIn && a.outAt === b.outAt && a.blendOut === b.blendOut;
}

/*
================
createMontageLines

A presenter's book of played layers' lines, keyed by installation (the
activation is the montage instance's identity): line(activation, play,
seconds) returns the line of the section the play is in, the same object
while the play and its section hold. The book is the presenter's own (a
WeakMap: an installation no longer played takes its line with it).
================
*/
export function createMontageLines() {
	type Row = { play: MontagePlay; section: number; line: LayerClock; };
	const rows = new WeakMap<AnimationActivation, Row>();
	return ( activation: AnimationActivation, play: MontagePlay, seconds: number ): LayerClock => {
		const section = playSection( play, seconds );
		const row = rows.get( activation );
		if ( row && row.section === section && samePlay( row.play, play ) ) return row.line;
		const line = sectionLine( play, section );
		rows.set( activation, { play, section, line } );
		return line;
	};
}

/*
================
playedLayer

A layer as its line plays it at seconds: its time and weight are the
line's (lineSampleTime, lineWeight), one value for the pose, the GPU and
the slot ingest.
================
*/
export function playedLayer(
	layer: Omit<CharacterLayer, "time" | "weight" | "clock">,
	line: LayerClock,
	seconds: number
): CharacterLayer {
	return { ...layer, time: lineSampleTime( line, seconds ), weight: lineWeight( line, seconds ), clock: line };
}

/*
================
lineFollows

Whether time and weight at seconds are on the line: the time within
LINE_TOLERANCE of lineSampleTime, the weight within rounding of lineWeight.
A loop's cursor wraps and its line does not, so a wrap leaves the line.
================
*/
export function lineFollows( line: LayerClock, time: number, weight: number, seconds: number ): boolean {
	if ( Math.abs( lineSampleTime( line, seconds ) - time ) > LINE_TOLERANCE ) return false;
	return Math.abs( lineWeight( line, seconds ) - weight ) <= LINE_WEIGHT_SLACK;
}

/*
================
anchoredLine

source's line moved to pass through time at seconds: the same rate,
weight ramp and end, so only where the time stands changes.
================
*/
export function anchoredLine( source: LayerClock, time: number, seconds: number ): LayerClock {
	return {
		at: seconds,
		time,
		rate: source.rate,
		weight: source.weight + source.weightRate * (seconds - source.at),
		weightRate: source.weightRate,
		end: source.end
	};
}
