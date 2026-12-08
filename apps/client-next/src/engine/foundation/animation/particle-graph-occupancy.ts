/*
===========================================================================

particle-graph-occupancy.ts - how many slots each emitter of a graph holds at once

The particle graph (runtime/renderer/device/particle-graph-shader.ts) gives
each emitter a fixed range of slots, sized when the effect compiles
(program.ts). The compile bound multiplies an emitter's limit by its
parent's whole range and by its descendants' tails; over the effect
catalogue it reserved 4.7 times the slots the effects ever hold. A
monster's death (monster/dead/dead_redblood.efp) reserved 6,421 slots and
holds 514, and a party fight's hit effects filled the render budget
(#6067).

This module replays the executor's occupancy rules tick by tick and
reports each emitter's high-water mark, the count the executor's
reserveSlot reaches (it takes a released slot before a new one):

- a tick retires the live elements whose age reached their lifetime, then
  releases the dead elements that hold no children (AF2A40 keeps an
  expired element until its last child is released), then ticks the
  emitters in order, parents before children;
- an emission emitter's births follow particleEmission (AEFEA0) on each
  live parent's integer frame, the parent's accumulator less one at each
  retirement;
- a fixed birth takes its own slot once its tick comes and its parent slot
  is occupied (tickParent's rule);
- a root element and a looping element wrap their clock instead of
  retiring. The executor does so for a looping actor (keepRoots); a
  one-shot play holds a prefix of that run, so its count is never higher.

Checked against the executor: a bot-party capture read back the slot
high-water of 2,137 one-shot plays of 120 effects from the GPU, and this
replay was at or above every emitter's count (#6067).

The rules mirror particle-graph-shader.ts (retireSlots, releaseSlots,
tickEmitter): a change there changes this replay too, or a range comes
out short and the executor drops births past it.

Port-only, not native: the original allocates elements from pools as it
emits; the port's executor needs each range fixed before it ticks.

===========================================================================
*/

import { particleEmission } from "@/engine/foundation/animation/particle-emission";
import type { ParticleEmitter } from "@/engine/foundation/animation/particle-graph-plan";

// The replayed ticks (50 s at 20 Hz). Measured on the whole effect
// catalogue: every emitter's high-water mark is the same at 1,000 and at
// 3,000 ticks.
export const OCCUPANCY_TICKS = 1000;

/*
================
Element

One occupied slot: its birth tick and lifetime, whether its clock wraps,
whether it lives, the children it holds, its parent element (null for the
holder), the emission accumulators it parents, and the accumulator its own
birth counts in.
================
*/
type Accumulator = { total: number; };
type Element = {
	readonly birth: number;
	readonly frames: number;
	readonly wraps: boolean;
	readonly parent: Element | null;
	readonly group: Accumulator | null;
	readonly groups: Map<number, Accumulator>;
	alive: boolean;
	children: number;
};

/*
================
Ranges

Each emitter's slots (null when free), its free slots, and for a fixed
emitter which births were placed: a fixed slot is born once.
================
*/
type Ranges = {
	readonly slots: (Element | null)[][];
	readonly free: number[][];
	readonly placed: boolean[][];
};

/*
================
newElement
================
*/
function newElement( def: ParticleEmitter, tick: number, parent: Element | null, group: Accumulator | null ): Element {
	return {
		birth: tick,
		frames: def.frames,
		wraps: !!def.loop || def.parent < 0,
		parent,
		group,
		groups: new Map(),
		alive: true,
		children: 0
	};
}

/*
================
elementAge

An element's frame on tick; a wrapping element's clock restarts every
lifetime.
================
*/
function elementAge( element: Element, tick: number ): number {
	const age = tick - element.birth;
	return element.wraps && element.frames > 0 ? age % element.frames : age;
}

/*
================
retireElements

The start of a tick: a live element whose lifetime ran out dies, and its
accumulator gives its place back.
================
*/
function retireElements( ranges: Ranges, tick: number ) {
	for ( const range of ranges.slots ) {
		for ( const element of range ) {
			if ( !element || !element.alive || element.wraps || tick - element.birth < element.frames ) continue;
			element.alive = false;
			if ( element.group ) element.group.total = Math.max( 0, Math.fround( element.group.total - 1 ) );
		}
	}
}

/*
================
releaseElements

A dead element holding no children frees its slot and lets its parent go.
Children sit after their parents, so one pass from the last emitter frees
a whole finished chain.
================
*/
function releaseElements( ranges: Ranges ) {
	for ( let n = ranges.slots.length - 1; n >= 0; n-- ) {
		const range = ranges.slots[n]!;
		for ( let s = 0; s < range.length; s++ ) {
			const element = range[s];
			if ( !element || element.alive || element.children > 0 ) continue;
			if ( element.parent ) element.parent.children--;
			range[s] = null;
			ranges.free[n]!.push( s );
		}
	}
}

/*
================
emitBirths

Emission emitter n's births on tick, from the holder or each live parent,
each in a released slot before a new one.
================
*/
function emitBirths( ranges: Ranges, graph: readonly ParticleEmitter[], n: number, tick: number, holder: Element ) {
	const def = graph[n]!, emit = def.emission!, range = ranges.slots[n]!, free = ranges.free[n]!;
	const parents = def.parent < 0 ? [ holder ] : ranges.slots[def.parent]!.filter( e => e?.alive ) as Element[];
	for ( const parent of parents ) {
		let group = parent.groups.get( n );
		if ( !group ) parent.groups.set( n, group = { total: 0 } );
		const next = particleEmission( emit, group.total, parent === holder ? tick : elementAge( parent, tick ) );
		group.total = next.total;
		for ( let c = 0; c < next.emitted; c++ ) {
			range[free.pop() ?? range.length] = newElement( def, tick, parent === holder ? null : parent, group );
			if ( parent !== holder ) parent.children++;
		}
	}
}

/*
================
fixedParent

The parent element of fixed birth b: null for the holder, undefined while
its parent slot is empty.
================
*/
function fixedParent( ranges: Ranges, def: ParticleEmitter, b: number ): Element | null | undefined {
	if ( def.parent < 0 ) return null;
	return ranges.slots[def.parent]![def.parents[b] ?? -1] ?? undefined;
}

/*
================
placeFixedBirths

Fixed emitter n's births whose tick has come and whose parent slot is
occupied, each in its own slot.
================
*/
function placeFixedBirths( ranges: Ranges, graph: readonly ParticleEmitter[], n: number, tick: number ) {
	const def = graph[n]!, placed = ranges.placed[n]!;
	for ( let b = 0; b < def.births.length; b++ ) {
		const parent = placed[b] || tick < def.births[b]! ? undefined : fixedParent( ranges, def, b );
		if ( parent === undefined ) continue;
		placed[b] = true;
		ranges.slots[n]![b] = newElement( def, def.births[b]!, parent, null );
		if ( parent ) parent.children++;
	}
}

/*
================
particleGraphOccupancy

Each emitter's slot high-water mark over OCCUPANCY_TICKS: the most slots
it ever holds at once. A fixed emitter keeps its slot a birth.
================
*/
export function particleGraphOccupancy( graph: readonly ParticleEmitter[] ): number[] {
	const ranges: Ranges = {
		slots: graph.map( def => def.emission ? [] : def.births.map( () => null ) ),
		free: graph.map( () => [] ),
		placed: graph.map( def => def.births.map( () => false ) )
	};
	const holder: Element = {
		birth: 0,
		frames: 0,
		wraps: false,
		parent: null,
		group: null,
		groups: new Map(),
		alive: true,
		children: 0
	};
	const high = graph.map( def => def.emission ? 0 : def.births.length );
	for ( let tick = 0; tick < OCCUPANCY_TICKS; tick++ ) {
		retireElements( ranges, tick );
		releaseElements( ranges );
		for ( let n = 0; n < graph.length; n++ ) {
			if ( !graph[n]!.emission ) {
				placeFixedBirths( ranges, graph, n, tick );
				continue;
			}
			emitBirths( ranges, graph, n, tick, holder );
			high[n] = Math.max( high[n]!, ranges.slots[n]!.length );
		}
	}
	return high;
}
