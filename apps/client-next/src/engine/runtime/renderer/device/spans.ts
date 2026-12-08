/*
===========================================================================

spans.ts - a grow-only span allocator over a store's words

Unreal's GPUScene keeps its instance data in FGrowOnlySpanAllocator: a
range is taken from the first free span that fits, else from the top, and
never moves; a freed range merges with its free neighbours. The particle
graphs' state pages and plan store allocate their ranges here
(particle-graphs.ts).

===========================================================================
*/

/*
================
Spans

A grow-only span allocator over a store's words, as Unreal's GPUScene
keeps its instance data (FGrowOnlySpanAllocator): a range is taken from
the first free span that fits, else from the top, and never moves; a
freed range merges with its free neighbours. A range is released into
released and only becomes free at the next frame's start (settleSpans),
once the frame that last named it has submitted.
================
*/
export type Spans = { readonly free: [number, number][]; top: number; readonly released: [number, number][]; };

/*
================
newSpans
================
*/
export function newSpans(): Spans {
	return { free: [], top: 0, released: [] };
}

/*
================
takeSpan

words from the first free span that fits, else from the top while it
stays within limit; -1 when neither has room.
================
*/
export function takeSpan( spans: Spans, words: number, limit: number ): number {
	const free = spans.free;
	for ( let i = 0; i < free.length; i++ ) {
		const range = free[i]!, start = range[0];
		if ( range[1] < words ) continue;
		range[0] += words;
		range[1] -= words;
		if ( !range[1] ) free.splice( i, 1 );
		return start;
	}
	if ( spans.top + words > limit ) return -1;
	spans.top += words;
	return spans.top - words;
}

/*
================
freeSpan

Returns a range to the free list, merged with the free spans before and
after it (FGrowOnlySpanAllocator::Free).
================
*/
export function freeSpan( spans: Spans, start: number, words: number ) {
	const free = spans.free;
	let before = -1, after = -1;
	for ( let i = 0; i < free.length; i++ ) {
		if ( free[i]![0] === start + words ) after = i;
		if ( free[i]![0] + free[i]![1] === start ) before = i;
	}
	if ( before < 0 && after < 0 ) {
		free.push( [ start, words ] );
		return;
	}
	if ( before < 0 ) {
		free[after]![0] = start;
		free[after]![1] += words;
		return;
	}
	free[before]![1] += words + (after < 0 ? 0 : free[after]![1]);
	if ( after >= 0 ) free.splice( after, 1 );
}

/*
================
settleSpans

The ranges released before this frame become free.
================
*/
export function settleSpans( spans: Spans ) {
	for ( const [start, words] of spans.released ) freeSpan( spans, start, words );
	spans.released.length = 0;
}
