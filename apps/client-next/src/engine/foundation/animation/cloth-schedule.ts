/*
===========================================================================

cloth-schedule.ts - the CPU half of a GPU cloth: when the solver runs and
with which random gusts

The GPU cloth pass (device/cloth-pass.ts) holds the solver's state and
does every step of cloth-stream.ts's update on the GPU: the anchors
skinned from the draw's own palette, the integration, the constraints
and the stream entries the skinned shader reads. What stays on the CPU is
what a frame cannot know on the GPU, and costs no skeleton:

- the frame's operations, by the same branches as cloth-stream.ts update
  (first frame, stop, off, restart, a step due, nothing), with the same
  clock (A9EFB0: a 200 ms cap, 50 ms steps) and the same deltas;
- the gust gate's random draws (A77530: random() % windPeriod == 0, one
  an integrated vertex a step, in vertex order), from the shared
  presentation random, so every other consumer sees the stream it did;
- the wind vector (force or the facing, times the speed's wind).

Off frames anchor the integrated slots every frame on the GPU, which is
what createClothVertices did, so a restart starts from the last off
frame's anchors without keeping a pose's inputs.

===========================================================================
*/
import type { ClothData } from "./cloth";
import type { ClothGpuPlan } from "./cloth-gpu-plan";

// cloth.ts: the step and the accumulator cap (A9EFB0).
const STEP_MS = 50;
const MAX_ACCUMULATOR_MS = 200;
// MAX_ACCUMULATOR_MS / STEP_MS.
export const CLOTH_MAX_STEPS = 4;
// A77530: positive speed clamps to .2..1 before scaling by 900; +100.
const WIND_MIN = 0.2;
const WIND_MAX = 1;
const WIND_SCALE = 900;
const WIND_BASE = 100;
const MS = 1000;
const GUST_BITS = 32;
// The operations (cloth-pass.ts runs them in this order).
export const CLOTH_OP_CLEAR_MOVED = 1;
export const CLOTH_OP_STOP = 2;
export const CLOTH_OP_ANCHOR_INTEGRATED = 4;
export const CLOTH_OP_FIRST = 8;
export const CLOTH_OP_RESTART = 16;
export const CLOTH_OP_STEP = 32;

/*
================
ClothCommand

One frame's work for a cloth's GPU state: ops, steps, the wind before
each vertex's weight (x, y, z) and each step's gust bits (gustWords a
step, bit k of the step's words for integrated vertex k). One record a
schedule, rewritten per frame.
================
*/
export type ClothCommand = {
	op: number;
	steps: number;
	wind: Float32Array;
	gustWords: number;
	gusts: Uint32Array;
};

/*
================
createClothSchedule

random is the shared presentation random (character-cloth.ts).
================
*/
export function createClothSchedule( data: ClothData, plan: ClothGpuPlan, random: () => number ) {
	const gustWords = Math.ceil( plan.integrated / GUST_BITS );
	const command: ClothCommand = {
		op: 0,
		steps: 0,
		wind: new Float32Array( 3 ),
		gustWords,
		gusts: new Uint32Array( Math.max( 1, gustWords * CLOTH_MAX_STEPS ) )
	};
	let lastTime: number | undefined, lastEnabled = false, elapsed = 0, moved = false;

	/*
	================
	drawGusts

	Step s's gust bits, drawing one random number an integrated vertex.
	================
	*/
	function drawGusts( s: number ) {
		const at = s * gustWords;
		command.gusts.fill( 0, at, at + gustWords );
		for ( let k = 0; k < plan.integrated; k++ ) {
			if ( random() % data.windPeriod === 0 ) command.gusts[at + (k >> 5)]! |= 1 << (k & (GUST_BITS - 1));
		}
	}

	/*
	================
	advance

	cloth.ts advance's clock: deltaMs more, capped, drained in steps.
	================
	*/
	function advance( deltaMs: number ) {
		elapsed = Math.min( MAX_ACCUMULATOR_MS, elapsed + Math.max( 0, deltaMs ) );
		command.steps = 0;
		while ( elapsed >= STEP_MS ) {
			drawGusts( command.steps++ );
			elapsed -= STEP_MS;
		}
	}

	/*
	================
	setWind
	================
	*/
	function setWind( direction: readonly number[], speed: number ) {
		const force = data.force ?? direction;
		const wind = (speed > 0 ? Math.max( WIND_MIN, Math.min( WIND_MAX, speed ) ) * WIND_SCALE : speed) + WIND_BASE;
		for ( let axis = 0; axis < 3; axis++ ) command.wind[axis] = Math.fround( force[axis]! * wind );
	}

	/*
	================
	off

	An off frame: the first one (or the first ever) clears every flag; each
	anchors the integrated slots.
	================
	*/
	function off( seconds: number ): ClothCommand {
		const stopping = lastTime === undefined || lastEnabled;
		command.op |= CLOTH_OP_ANCHOR_INTEGRATED | (stopping ? CLOTH_OP_STOP : 0);
		lastTime = seconds;
		lastEnabled = false;
		return command;
	}

	return {
		/*
		================
		update

		The frame's command, or null when the GPU state needs nothing.
		The branches are cloth-stream.ts update's, in its order.
		================
		*/
		update(
			seconds: number,
			enabled: boolean,
			motion: { direction: readonly number[]; speed: number; }
		): ClothCommand | null {
			command.op = moved ? CLOTH_OP_CLEAR_MOVED : 0;
			command.steps = 0;
			moved = false;
			const deltaMs = lastTime === undefined ? 0 : Math.trunc( seconds * MS ) - Math.trunc( lastTime * MS );
			if ( !enabled ) return off( seconds );
			setWind( motion.direction, motion.speed );
			const pending = elapsed + Math.max( 0, deltaMs ) >= STEP_MS;
			if ( lastTime === undefined ) {
				command.op |= CLOTH_OP_FIRST;
				elapsed = 0;
				advance( deltaMs );
			} else if ( !lastEnabled ) {
				command.op |= CLOTH_OP_RESTART;
				elapsed = 0;
				advance( deltaMs );
			} else if ( pending ) {
				command.op |= CLOTH_OP_STEP;
				advance( deltaMs );
			} else {
				return command.op ? command : null;
			}
			lastTime = seconds;
			lastEnabled = true;
			moved = true;
			return command;
		}
	};
}

export type ClothSchedule = ReturnType<typeof createClothSchedule>;
