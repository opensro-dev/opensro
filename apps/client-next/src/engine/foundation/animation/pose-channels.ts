/*
===========================================================================

pose-channels.ts - one clip channel's value at a clip time

Owns keyframe interpolation (cubic spline, step, slerp, linear) and the
two caches it reads: each clip's timeline cursors and one clip's
quaternion brackets. A channel's result depends only on its values, its
cursor and its bracket, so a caller may sample nodes in any groups and any
order and get the bytes of one whole pass (animation-pose.ts).

The bracket scratch is one reusable clip's, not a cache for every admitted
animation: switching clips refills it, and admitting a longer clip grows
it only when a pose samples that clip, after frame admission has charged
the pose's updated budget.

===========================================================================
*/
import type { CharacterClip, CharacterModel } from "@/engine/contracts/character";
import { createAnimationTimelines } from "./animation-timelines";

// A node's three TRS paths, the order clips, GPU tables and mixers use.
export const PATH_TRANSLATION = 0;
export const PATH_ROTATION = 1;
export const PATH_SCALE = 2;
export const PATHS = 3;
// Floats in a translation or scale, and in a rotation quaternion.
export const VECTOR_WIDTH = 3;
export const QUATERNION_WIDTH = 4;
// A rotation bracket record: its low key, hemisphere sign, angle and sine.
const BRACKET_WORDS = 4;
const BRACKET_LOW = 0;
const BRACKET_SIGN = 1;
const BRACKET_ANGLE = 2;
const BRACKET_SINE = 3;
// Below this sine the two keys are parallel and slerp weighs linearly.
const SLERP_EPSILON = 1e-6;
// A CUBICSPLINE key's records: in-tangent, value, out-tangent.
const SPLINE_IN = 0;
const SPLINE_VALUE = 1;
const SPLINE_OUT = 2;
const SPLINE_RECORDS = 3;

export type ChannelClocks = ReturnType<typeof createAnimationTimelines>;
type Cursor = ChannelClocks["cursors"][number];
type ChannelKind = CharacterClip["channels"][number]["path"];

/*
================
channelPath

The TRS path a channel animates.
================
*/
export function channelPath( kind: ChannelKind ): number {
	if ( kind === "translation" ) return PATH_TRANSLATION;
	return kind === "rotation" ? PATH_ROTATION : PATH_SCALE;
}

/*
================
pathWidth
================
*/
export function pathWidth( path: number ): number {
	return path === PATH_ROTATION ? QUATERNION_WIDTH : VECTOR_WIDTH;
}

/*
================
sampleCubic

Hermite interpolation between the cursor's keys, tangents scaled by the
key span (glTF CUBICSPLINE).
================
*/
function sampleCubic( values: Float32Array, cursor: Cursor, target: Float32Array, width: number ) {
	const { low, next, span, fraction } = cursor;
	const t = fraction, t2 = t * t, t3 = t2 * t;
	for ( let c = 0; c < width; c++ ) {
		target[c] = (2 * t3 - 3 * t2 + 1) * values[(low * SPLINE_RECORDS + SPLINE_VALUE) * width + c]! +
			(t3 - 2 * t2 + t) * span * values[(low * SPLINE_RECORDS + SPLINE_OUT) * width + c]! +
			(-2 * t3 + 3 * t2) * values[(next * SPLINE_RECORDS + SPLINE_VALUE) * width + c]! +
			(t3 - t2) * span * values[(next * SPLINE_RECORDS + SPLINE_IN) * width + c]!;
	}
}

/*
================
sampleStep

The cursor's low key as it is (STEP, or a channel at one key).
================
*/
function sampleStep( values: Float32Array, cursor: Cursor, target: Float32Array, width: number ) {
	for ( let c = 0; c < width; c++ ) target[c] = values[cursor.low * width + c]!;
}

/*
================
sampleLinear
================
*/
function sampleLinear( values: Float32Array, cursor: Cursor, target: Float32Array, width: number ) {
	const { low, next, fraction } = cursor;
	for ( let c = 0; c < width; c++ ) {
		target[c] = values[low * width + c]! * (1 - fraction) + values[next * width + c]! * fraction;
	}
}

/*
================
createChannelSampler

A pose's channel sampler; model sizes its first bracket scratch.
================
*/
export function createChannelSampler( model: CharacterModel ) {
	let brackets = new Float64Array(
		model.clips.reduce( ( max, clip ) => Math.max( max, clip.channels.length ), 0 ) * BRACKET_WORDS
	).fill( NaN );
	let bracketClip: CharacterClip | undefined;
	const timelines = new Map<CharacterClip, ChannelClocks>();

	/*
	================
	bracket

	The rotation bracket of the channel at at between keys low and next,
	computed once per low key.
	================
	*/
	function bracket( values: Float32Array, low: number, next: number, at: number ) {
		if ( brackets[at + BRACKET_LOW] === low ) return;
		let dot = 0;
		for ( let i = 0; i < QUATERNION_WIDTH; i++ ) {
			dot += values[low * QUATERNION_WIDTH + i]! * values[next * QUATERNION_WIDTH + i]!;
		}
		const sign = dot < 0 ? -1 : 1;
		dot = Math.min( 1, Math.abs( dot ) );
		const angle = Math.acos( dot );
		brackets[at + BRACKET_LOW] = low;
		brackets[at + BRACKET_SIGN] = sign;
		brackets[at + BRACKET_ANGLE] = angle;
		brackets[at + BRACKET_SINE] = Math.sin( angle );
	}

	/*
	================
	sampleSlerp

	Spherical interpolation of channelIndex's quaternion keys, the shorter
	way round.
	================
	*/
	function sampleSlerp( values: Float32Array, cursor: Cursor, channelIndex: number, target: Float32Array ) {
		const { low, next, fraction } = cursor, at = channelIndex * BRACKET_WORDS;
		bracket( values, low, next, at );
		const sign = brackets[at + BRACKET_SIGN]!,
			angle = brackets[at + BRACKET_ANGLE]!,
			sin = brackets[at + BRACKET_SINE]!;
		const left = sin < SLERP_EPSILON ? 1 - fraction : Math.sin( (1 - fraction) * angle ) / sin,
			right = sin < SLERP_EPSILON ? fraction : Math.sin( fraction * angle ) / sin;
		for ( let i = 0; i < QUATERNION_WIDTH; i++ ) {
			target[i] = values[low * QUATERNION_WIDTH + i]! * left +
				values[next * QUATERNION_WIDTH + i]! * right * sign;
		}
	}

	return {
		/*
		================
		clocks

		The clip's timeline cursors at time, with its bracket scratch ready:
		every sampled layer needs both before its channels.
		================
		*/
		clocks( clip: CharacterClip, time: number ): ChannelClocks {
			if ( brackets.length < clip.channels.length * BRACKET_WORDS ) {
				brackets = new Float64Array( clip.channels.length * BRACKET_WORDS );
				bracketClip = undefined;
			}
			if ( bracketClip !== clip ) {
				brackets.fill( NaN );
				bracketClip = clip;
			}
			let clocks = timelines.get( clip );
			if ( !clocks ) {
				clocks = createAnimationTimelines( clip );
				timelines.set( clip, clocks );
			}
			clocks.sample( time );
			return clocks;
		},
		/*
		================
		sample

		Channel channelIndex of clip at its cursor in clocks, written to target
		(width floats).
		================
		*/
		sample(
			clip: CharacterClip,
			clocks: ChannelClocks,
			channelIndex: number,
			target: Float32Array,
			width: number
		) {
			const channel = clip.channels[channelIndex]!;
			const cursor = clocks.cursors[clocks.index[channelIndex]!]!;
			if ( channel.interpolation === "CUBICSPLINE" ) return sampleCubic( channel.values, cursor, target, width );
			if ( channel.interpolation === "STEP" || cursor.next === cursor.low ) {
				return sampleStep( channel.values, cursor, target, width );
			}
			if ( width === QUATERNION_WIDTH ) return sampleSlerp( channel.values, cursor, channelIndex, target );
			sampleLinear( channel.values, cursor, target, width );
		}
	};
}

export type ChannelSampler = ReturnType<typeof createChannelSampler>;
