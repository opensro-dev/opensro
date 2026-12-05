/*
===========================================================================

particle-gpu-program.ts - a particle program's tick rules, laid out for
the GPU particle pass

An emitted particle's birth samples the shared random table once
(initializeParticle, on the CPU); every tick after it is advanceParticle
(particle-program.ts): attraction toward the origin on its frames, the
velocity added to the position, the rotation times the spin and the
angular velocity, and on the scale frames one random draw into the scale
graph. The GPU pass (device/particle-shader.ts advanceTicks) runs those
ticks from the birth record, so the CPU does no per-particle work after a
birth. The block holds what the ticks read, the same for every particle
of a primitive:

  vec4 0      flags, attraction, scale keys, 0
  vec4 1..4   the spin matrix
  vec4 5..8   the angular velocity matrix
  vec4 9      the constant rotation step a tick takes (tickRotationStep of
              the identity and spin times angular velocity), for the
              presentation's turn between ticks
  vec4 10..   the scale graph's keys: time, value x y z
  then        the scale frames' bits, then the attraction frames' bits,
              FRAME_WORDS words each (bit n: frame n)

A particle's scale draws are reserved at its birth (scaleDraws): the
cursor moves past them at once, and the GPU draws them in order from the
reserved base. Deliberate deviation: the CPU drew them at each scale
tick, interleaved with every other particle drawn that frame, so which
table entries a particle reads differs; the entries come from the same
table in the same per-particle order, and the result no longer depends
on which actors a frame drew.

===========================================================================
*/
import { identity } from "@/engine/foundation/rendering/world-math";
import { multiply } from "@/engine/foundation/math/pose-math";
import { ROTATION_WORK, tickRotationStep } from "./particle-presentation";
import type { ParticleProgram } from "./particle-program";

// advanceParticle's frame limit (particle-program.ts): a frame past it throws.
export const PARTICLE_MAX_FRAME = 1200;
// The words of one frame bit set: PARTICLE_MAX_FRAME + 1 bits, in whole vec4s.
export const PARTICLE_FRAME_WORDS = 40;
// The block's flags (vec4 0 x).
export const PROGRAM_SPIN = 1;
export const PROGRAM_ANGULAR = 2;
export const PROGRAM_SCALE = 4;
export const PROGRAM_ATTRACT = 8;
export const PROGRAM_ATTRACT_ALWAYS = 16;
// Where the block's parts start, in vec4s.
const SPIN_AT = 1;
const ANGULAR_AT = 5;
const STEP_AT = 9;
const KEYS_AT = 10;
const VEC4 = 4;
const MATRIX = 16;
const BITS = 32;
// A2E980: whole 50 ms ticks.
const TICKS_PER_SECOND = 20;

/*
================
gpuProgramFits

Whether the GPU pass can run program's ticks: every frame it names fits
the frame bit sets.
================
*/
export function gpuProgramFits( program: ParticleProgram ): boolean {
	const frames = [ ...(program.scaleFrames ?? []), ...(program.attractionFrames ?? []) ];
	return frames.every( frame => Number.isInteger( frame ) && frame >= 0 && frame <= PARTICLE_MAX_FRAME );
}

/*
================
scaleDraws

The random draws a particle of program living lifetime seconds can take
after its birth: one a scale frame it can reach (advanceParticle draws on
frame n + 1 while advancing from n).
================
*/
export function scaleDraws( program: ParticleProgram, lifetime: number ): number {
	if ( !program.scale || !program.scaleFrames ) return 0;
	const last = Math.min( PARTICLE_MAX_FRAME, Math.ceil( lifetime * TICKS_PER_SECOND ) );
	let draws = 0;
	for ( const frame of program.scaleFrames ) if ( frame >= 1 && frame <= last ) draws++;
	return draws;
}

/*
================
writeFrameBits

frames as bits into words at at.
================
*/
function writeFrameBits( words: Uint32Array, at: number, frames: readonly number[] ): void {
	for ( const frame of frames ) words[at + (frame >> 5)]! |= 1 << (frame & (BITS - 1));
}

/*
================
particleGpuProgram

program's block (the layout above), as floats over the words it shares.
================
*/
export function particleGpuProgram( program: ParticleProgram ): Float32Array {
	const keys = program.scale ?? [];
	const bitsAt = (KEYS_AT + keys.length) * VEC4;
	const words = new Uint32Array( bitsAt + 2 * PARTICLE_FRAME_WORDS );
	const floats = new Float32Array( words.buffer );
	const spin = program.spin ? Float32Array.from( program.spin ) : identity();
	const angular = program.rVelocity ? Float32Array.from( program.rVelocity ) : identity();
	const always = program.attraction !== undefined && program.attractionFrames === undefined;
	floats[0] = (program.spin ? PROGRAM_SPIN : 0) | (program.rVelocity ? PROGRAM_ANGULAR : 0) |
		(program.scale && program.scaleFrames ? PROGRAM_SCALE : 0) |
		(program.attraction !== undefined ? PROGRAM_ATTRACT : 0) | (always ? PROGRAM_ATTRACT_ALWAYS : 0);
	floats[1] = program.attraction ?? 0;
	floats[2] = keys.length;
	floats.set( spin, SPIN_AT * VEC4 );
	floats.set( angular, ANGULAR_AT * VEC4 );
	const turned = new Float32Array( MATRIX ), once = new Float32Array( MATRIX );
	multiply( identity(), spin, once );
	multiply( once, angular, turned );
	tickRotationStep( identity(), turned, floats, STEP_AT * VEC4, new Float64Array( ROTATION_WORK ) );
	for ( let k = 0; k < keys.length; k++ ) {
		const at = (KEYS_AT + k) * VEC4;
		floats[at] = keys[k]!.time;
		floats.set( keys[k]!.value.slice( 0, 3 ), at + 1 );
	}
	writeFrameBits( words, bitsAt, program.scaleFrames ?? [] );
	writeFrameBits( words, bitsAt + PARTICLE_FRAME_WORDS, program.attractionFrames ?? [] );
	return floats;
}
