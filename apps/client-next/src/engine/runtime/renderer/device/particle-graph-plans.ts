/*
===========================================================================

particle-graph-plans.ts - the particle graph plan store

Every particle graph instance reads its model's plan image from one
storage binding, the plan store. A plan is uploaded once, at its image's
first instance, and keeps its offset for life: the store is a grow-only
span allocator (spans.ts), as Unreal's GPUScene keeps its instance data
(FGrowOnlySpanAllocator), and it grows by a GPU copy recorded in the
frame's encoder, as Unreal resizes a GPUScene buffer inside the frame's
render graph. Nothing is repacked and no plan is uploaded twice.

A plan no instance uses idles where it lies, so the same skill cast again
names it with no upload. The oldest idle plans are let go once idle plans
pass a budget: a model replanned (character-models.ts) brings a new image,
so without letting go the store only grew (live 12-06: past the 128 MiB
binding limit, which failed the renderer). Party hunt 12-08 (#6056):
shedding by repacking rewrote the whole store about every 3 s, and with
the next upload's regrowth those bursts stalled queue writes 100-330 ms.

===========================================================================
*/
import type { ParticleGraphImage } from "@/engine/foundation/animation/particle-graph-image";
import type { Retire } from "./retirement";
import { GROWTH, STORAGE_COPY, USAGE_COPY_SRC, WORD_BYTES } from "./particle-graph-gpu";
import { newSpans, settleSpans, takeSpan } from "./spans";

// An image whose plan found no room: its instance steps and draws nothing,
// and the renderer keeps running.
export const NO_PLAN = -1;
// The store's first size, in words.
const PLAN_START_WORDS = 1 << 16;
// Idle plans are let go past this many words (4 MiB), or past this share
// of the binding limit on a small device.
const PLAN_IDLE_WORDS = 1 << 20;
const PLAN_IDLE_LIMIT_SHARE = 0.5;
// The store is a copy source too: it grows by a GPU copy (growPlans).
const PLAN_USAGE = STORAGE_COPY | USAGE_COPY_SRC;
const PLAN_LABEL = "particle-graph-plans";

/*
================
PlanEntry
================
*/
type PlanEntry = {
	// The plan's word offset in the store.
	readonly at: number;
	// Live instances of the image; 0 while the plan idles.
	users: number;
};

/*
================
PlanCopy

A store growth: the old store's first words, copied into the new one by
the frame's encoder.
================
*/
type PlanCopy = { readonly source: GPUBuffer; readonly target: GPUBuffer; readonly words: number; };

/*
================
createGraphPlans

The plan store of a device whose storage bindings hold storageLimit
bytes: the store never outgrows one binding.
================
*/
export function createGraphPlans( device: GPUDevice, retire: Retire, storageLimit: number ) {
	const limitWords = Math.floor( storageLimit / WORD_BYTES );
	const idleBudget = Math.min( PLAN_IDLE_WORDS, Math.floor( limitWords * PLAN_IDLE_LIMIT_SHARE ) );
	const plans = new Map<ParticleGraphImage, PlanEntry>();
	// The idle plans, oldest first.
	const idle = new Map<ParticleGraphImage, PlanEntry>();
	const spans = newSpans();
	// Store growths waiting for the frame's encoder.
	const copies: PlanCopy[] = [];
	// inUse and idleWords are the words of plans in use and idle.
	let capacity = Math.min( PLAN_START_WORDS, limitWords ), inUse = 0, idleWords = 0;
	let buffer = device.createBuffer( { label: PLAN_LABEL, size: capacity * WORD_BYTES, usage: PLAN_USAGE } );

	/*
	================
	grow

	A store of room for words, which the frame's encoder fills with the old
	store's first kept words (encodeCopies).
	================
	*/
	function grow( words: number, kept: number ) {
		capacity = Math.min( Math.max( words, capacity * GROWTH ), limitWords );
		const next = device.createBuffer( { label: PLAN_LABEL, size: capacity * WORD_BYTES, usage: PLAN_USAGE } );
		copies.push( { source: buffer, target: next, words: kept } );
		buffer = next;
	}

	/*
	================
	writeTarget

	The buffer a plan at word at is written to. Queue writes land before
	the frame's copies run, so a range a pending copy carries is written to
	that copy's source, and the copy brings it into the new store.
	================
	*/
	function writeTarget( at: number ): GPUBuffer {
		for ( const copy of copies ) {
			if ( at < copy.words ) return copy.source;
		}
		return buffer;
	}

	/*
	================
	wake

	An idle plan is in use again.
	================
	*/
	function wake( image: ParticleGraphImage ) {
		idle.delete( image );
		idleWords -= image.plan.length;
		inUse += image.plan.length;
	}

	/*
	================
	shed

	Lets the oldest idle plans go until idle plans hold at most budget
	words. Their spans free at the next frame (settle); no other plan moves
	and nothing is uploaded.
	================
	*/
	function shed( budget: number ) {
		for ( const [image, entry] of idle ) {
			if ( idleWords <= budget ) return;
			idle.delete( image );
			plans.delete( image );
			idleWords -= image.plan.length;
			spans.released.push( [ entry.at, image.plan.length ] );
		}
	}

	return {
		/*
		================
		acquire

		The store's offset of image's plan, for one more instance: an idle
		plan is named again where it lies; a new one takes a span (growing
		the store when the span lies past it) and uploads only its own words.
		NO_PLAN when the binding limit leaves no room; the idle plans are then
		let go, free at the next frame.
		================
		*/
		acquire( image: ParticleGraphImage ): number {
			const known = plans.get( image ), words = image.plan.length;
			if ( known ) {
				if ( known.users++ === 0 ) wake( image );
				return known.at;
			}
			const top = spans.top, at = takeSpan( spans, words, limitWords );
			if ( at < 0 ) {
				shed( 0 );
				return NO_PLAN;
			}
			if ( at + words > capacity ) grow( at + words, top );
			plans.set( image, { at, users: 1 } );
			inUse += words;
			device.queue.writeBuffer( writeTarget( at ), at * WORD_BYTES, image.plan );
			return at;
		},
		/*
		================
		release

		An instance of image that acquired its plan left. Once no instance
		uses the plan, it idles where it lies until idle plans pass the
		budget.
		================
		*/
		release( image: ParticleGraphImage ) {
			const entry = plans.get( image );
			if ( !entry || --entry.users > 0 ) return;
			inUse -= image.plan.length;
			idleWords += image.plan.length;
			idle.set( image, entry );
			if ( idleWords > idleBudget ) shed( idleBudget );
		},
		/*
		================
		settle

		The previous frame has submitted: the spans let go before it are free.
		================
		*/
		settle() {
			settleSpans( spans );
		},
		/*
		================
		encodeCopies

		This frame's store growths, oldest first; each old store is retired
		once its copy is recorded.
		================
		*/
		encodeCopies( encoder: GPUCommandEncoder ) {
			for ( const copy of copies ) {
				if ( copy.words > 0 ) {
					encoder.copyBufferToBuffer( copy.source, 0, copy.target, 0, copy.words * WORD_BYTES );
				}
				retire( copy.source );
			}
			copies.length = 0;
		},
		buffer: (): GPUBuffer => buffer,
		inUse: (): number => inUse,
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const copy of copies ) copy.source.destroy();
			copies.length = 0;
			buffer.destroy();
		}
	};
}

export type GraphPlans = ReturnType<typeof createGraphPlans>;
