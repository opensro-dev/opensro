/*
===========================================================================

animation-dispatch.ts - the animation key cursors (ADD670 / AE0450)

The presenter owns the animation installations; this module owns their
key cursors: how far each installation's clock has travelled, and which
clip ranges a frame must dispatch (sound, particles, material keys).
Pose sampling is a separate consumer and is not a substitute for key
dispatch. The cursor arithmetic mirrors the native dispatch bit for bit,
including its x87-shaped truncations; where the port deliberately
departs from a native quirk, the departure is marked at the rule.

===========================================================================
*/
import type { CharacterLayer, LayerClock } from "@/engine/contracts/character";
import { anchoredLine, lineFollows } from "./actor-clock";
import type { AnimationActivation } from "./animation-activation";

// Native dispatches the event list before the timed list.
const LANES = [ "event", "timed" ] as const;

/*
================
AnimationDispatch

One installation's dispatch for one frame: the clip ranges to fire and
the monotonic distance travelled through them, for audio expiry.
================
*/
export interface AnimationDispatch {
	readonly activation: AnimationActivation;
	readonly layer: CharacterLayer;
	readonly durationMs: number;
	readonly ranges: readonly (readonly [number, number])[];
	/** Monotonic distance travelled through dispatch ranges, for audio expiry. */
	readonly elapsedMs: number;
}

/*
================
CursorRow

One installation's key cursor, and the dispatch row its step rewrites in
place. Its ranges escape: model animation packs them into the published
clock, and last frame's clock table is still read during the next step
(presentation-view keepShown, actor-appearance carryClock, socket query
rows, a fading copy's capture). So a cursor owns two range lists with
their pairs (spans, grown on demand) and writes them in turn: a step
never rewrites the ranges its previous step published.
================
*/
interface CursorRow {
	previous: number;
	source: number;
	elapsed: number;
	cursor: number;
	carry: number;
	ranges: [[number, number][], [number, number][]];
	spans: [[number, number][], [number, number][]];
	turn: number;
	// The line the published cursor follows, and the producer's line it was
	// made from (cursorLayer).
	line?: LayerClock;
	lineSource?: LayerClock;
	dispatch: {
		activation: AnimationActivation;
		layer: CharacterLayer;
		durationMs: number;
		ranges: readonly (readonly [number, number])[];
		elapsedMs: number;
	};
}
/*
================
span

The index-th pair of a cursor's spans, set to [from, end]: a pair is made
once per index, then rewritten.
================
*/
function span( spans: [number, number][], index: number, from: number, end: number ): [number, number] {
	const pair = spans[index] ??= [ 0, 0 ];
	pair[0] = from;
	pair[1] = end;
	return pair;
}

/*
================
cursorLayer

A shared (group-clocked) installation's published layer: posed at its
integer cursor (ADD670), the one position the installation has, as an
Unreal montage instance has one Position. Its line predicts that cursor
for the GPU between frames, as Unreal's update-rate optimization
interpolates between ticks: the producer's line while the cursor follows
it, else that line moved through the cursor (at a loop wrap, or the
first frame's advance), kept while the cursor follows it.
================
*/
function cursorLayer(
	row: CursorRow,
	layer: CharacterLayer,
	time: number,
	seconds: number | undefined
): CharacterLayer {
	const source = layer.clock;
	if ( seconds === undefined || !source ) return { ...layer, time };
	const kept = row.lineSource === source ? row.line : undefined;
	if ( kept && lineFollows( kept, time, layer.weight, seconds ) ) return { ...layer, time, clock: kept };
	row.lineSource = source;
	row.line = lineFollows( source, time, layer.weight, seconds ) ? source : anchoredLine( source, time, seconds );
	return { ...layer, time, clock: row.line };
}

/*
================
createAnimationDispatch

The dispatch state for one presenter: the group cursor and one key
cursor per live installation.
================
*/
export function createAnimationDispatch() {
	let groupCursor = 0;
	// Per-step scratch, never returned: each layer's duration, and the
	// installations the step saw. Every actor steps every frame.
	const durations: number[] = [], keep = new Set<AnimationActivation>();
	const cursors = new Map<AnimationActivation, CursorRow>();
	// The step's answer, refilled by every step: valid until the next.
	const out: AnimationDispatch[] = [];
	return {
		/*
================
step

Advance every installation by deltaMs and return the ranges this frame
dispatches: event lane first, then the timed lane, as natively. With
seconds (the frame clock), a shared cursor's published layer carries the
line its cursor follows (cursorLayer).
================
		*/
		step(
			layers: readonly CharacterLayer[],
			deltaMs: number,
			duration: ( clip: string ) => number,
			seconds?: number
		): readonly AnimationDispatch[] {
			if ( !Number.isInteger( deltaMs ) || deltaMs < 0 ) throw Error( "Invalid animation dispatch delta" );
			let weights = 0, length = 0, advance = 0;
			durations.length = layers.length;
			for ( let i = 0; i < layers.length; i++ ) durations[i] = duration( layers[i]!.clip );
			for ( let i = 0; i < layers.length; i++ ) {
				const layer = layers[i]!, ms = durations[i]!;
				if (
					!layer.activation || !Number.isInteger( ms ) || ms < 0 || !Number.isFinite( layer.weight ) ||
					layer.weight < 0 || layer.weight > 1 || !Number.isFinite( layer.rate ?? 1 ) ||
					(layer.rate ?? 1) <= 0
				) throw Error( "Invalid animation dispatch installation" );
				if ( layer.lane !== "timed" || !layer.loop ) continue;
				const weight = Math.fround( layer.weight );
				weights = Math.fround( weights + weight );
				// Native truncates each weighted length before the integer accumulation.
				length = (length + Math.trunc( ms * weight )) >>> 0;
				advance = Math.fround( advance + deltaMs * weight );
			}
			const groupDuration = weights > 0 ? Math.trunc( length / weights ) : 0;
			groupCursor = groupDuration ? ((groupCursor + Math.trunc( advance / weights )) >>> 0) % groupDuration : 0;
			out.length = 0;
			keep.clear();
			for ( let laneIndex = 0, laneList = LANES; laneIndex < laneList.length; laneIndex++ ) {
				const lane = laneList[laneIndex]!;
				for ( let i = 0; i < layers.length; i++ ) {
					const layer = layers[i]!;
					if ( layer.lane !== lane ) continue;
					const activation = layer.activation!, ms = durations[i]!;
					if ( keep.has( activation ) ) throw Error( "Duplicate animation installation" );
					keep.add( activation );
					let row = cursors.get( activation );
					if ( !row ) {
						row = {
							previous: 0,
							source: 0,
							elapsed: 0,
							cursor: 0,
							carry: 0,
							ranges: [ [], [] ],
							spans: [ [], [] ],
							turn: 0,
							dispatch: { activation, layer, durationMs: 0, ranges: [], elapsedMs: 0 }
						};
						cursors.set( activation, row );
					}
					if ( !ms ) continue;
					const shared = lane === "timed" && layer.loop;
					let current: number;
					if ( shared ) {
						// AE05D0 owns this cursor: wrap the previous overflow, then accumulate
						// rate*delta while retaining the fraction. ADFFB0 constructs rate 1 and
						// cursor 0. The group clock is passed to AE0450 but only a state-0
						// installation rescales its phase from it (AE047C/AE0487), so a blend
						// changing groupDuration must never move an installation's position.
						// AE05F0's jbe preserves equality; AE05BC retains cursor % length.
						// Preserve the resulting full-cycle dispatch at the equality boundary.
						// Deliberate presentation deviation: AE05F0 wraps on `cursor > length`
						// while AE05BC retains `cursor % length`, so a cursor landing exactly on
						// the length is not wrapped yet reports a retained 0, and the next frame
						// dispatches a whole extra cycle - re-triggering every keyed effect in the
						// clip. The original rarely lands there because a 60 Hz truncated delta of
						// 16 ms divides few clip durations; a 4 ms delta at 240 Hz divides most, so
						// the rule reproduces at a frequency the original never exhibited. Wrapping
						// on `>=` keeps the cursor and the retained value consistent. Dispatch
						// ranges drive sound, particles and material keys only.
						if ( row.cursor >= ms ) row.cursor = row.cursor % ms;
						const value = row.carry + deltaMs * (layer.rate ?? 1), step = Math.trunc( value );
						row.carry = value - step;
						row.cursor = (row.cursor + step) >>> 0;
						current = row.cursor;
					} else current = Math.max( 0, Math.trunc( layer.time * 1000 ) );
					row.turn ^= 1;
					const ranges = row.ranges[row.turn]!, spans = row.spans[row.turn]!;
					ranges.length = 0;
					if ( layer.loop ) {
						// AE0503 branches on the installation cursor versus the retained cursor.
						// Accumulation only moves it backwards on a genuine modulo wrap.
						let remaining = shared ?
								(current >= row.previous ? current - row.previous : ms - row.previous + current) :
								Math.max( 0, current - row.source ),
							from = row.previous;
						while ( remaining > 0 ) {
							const end = Math.min( ms, from + remaining );
							if ( end > from ) ranges.push( span( spans, ranges.length, from, end ) );
							remaining -= end - from;
							from = 0;
						}
						row.previous = current % ms;
						row.source = current;
					} else {
						const end = Math.min( ms, current );
						if ( end > row.previous ) ranges.push( span( spans, ranges.length, row.previous, end ) );
						row.previous = end;
					}
					for ( let i = 0; i < ranges.length; i++ ) row.elapsed += ranges[i]![1] - ranges[i]![0];
					const dispatch = row.dispatch;
					dispatch.layer = shared ? cursorLayer( row, layer, (current % ms) / 1000, seconds ) : layer;
					dispatch.durationMs = ms;
					dispatch.ranges = ranges;
					dispatch.elapsedMs = row.elapsed;
					out.push( dispatch );
				}
			}
			for ( const key of cursors.keys() ) if ( !keep.has( key ) ) cursors.delete( key );
			return out;
		},
		/*
================
reset

Drop every cursor; the next step starts each installation at zero.
================
		*/
		reset() {
			groupCursor = 0;
			cursors.clear();
		}
	};
}
