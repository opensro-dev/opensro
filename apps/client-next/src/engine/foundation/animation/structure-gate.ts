/*
===========================================================================

structure-gate.ts - a fortress structure's open/shut motion

A CICATStruct's motion follows only its state word (+0x764) bit 2, the gate
open bit its pulley sets. At spawn (4FA3D6) it plays motion 0x3D (open) or
0 (shut) with no transition; on a state update (CICATStruct_OnFortressWarState
4F7BF0) a rising bit plays 0x7A (opening) and queues 0x3D, a falling bit
plays 0x51 (closing) and queues 0, each with a 200 ms blend. The bake names
a model's motion N "idle<N>" (0 is "stand"). A structure never fidgets: its
field init (4F4834) sets +0x454 bit 0, which skips CICharactor_Update's
random motion 7 (85DDE4).

===========================================================================
*/
import type { CharacterLayer } from "@/engine/contracts/character";
import { oneShotLayers, oneShotPlays } from "./one-shot-layers";
import type { MontagePlay } from "./actor-clock";

// 4F7BF0 tests state word bit 2 (mov al, 2 / test al, bl).
export const STRUCTURE_STATE_GATE_OPEN = 2;
export const GATE_CLIP_SHUT = "stand"; // motion 0, big_gate_ja_still.ban
export const GATE_CLIP_OPEN = "idle61"; // motion 0x3D, big_gate_ja_open.ban
export const GATE_CLIP_OPENING = "idle122"; // motion 0x7A, big_mun_ja_ing.ban
export const GATE_CLIP_CLOSING = "idle81"; // motion 0x51, big_gate_ja_open_clo.ban
// 4F7BF0 pushes 0xC8 ms as each motion's blend.
export const GATE_BLEND_SECONDS = .2;

/*
================
StructureGateMotion

The open bit last seen and, after a change, the transition clip and when
it started.
================
*/
export interface StructureGateMotion {
	readonly open: boolean;
	readonly transition?: string;
	readonly started: number;
}

/*
================
advanceStructureGate

The first sight is the spawn (no transition); a changed bit starts the
opening or closing clip. Unchanged returns the same object.
================
*/
export function advanceStructureGate(
	motion: StructureGateMotion | undefined,
	state: number,
	seconds: number
): StructureGateMotion {
	const open = (state & STRUCTURE_STATE_GATE_OPEN) !== 0;
	if ( !motion ) return { open, started: seconds };
	if ( motion.open === open ) return motion;
	return { open, transition: open ? GATE_CLIP_OPENING : GATE_CLIP_CLOSING, started: seconds };
}

/*
================
structureGateLayers

The base clip the gate rests in and, while a transition plays, its
one-shot over that base, `duration` seconds long, with its play
(oneShotPlays). A model without the gate clips keeps "stand".
================
*/
export function structureGateLayers(
	motion: StructureGateMotion,
	seconds: number,
	clips: ReadonlySet<string>,
	duration: number
): { base: string; layers: readonly CharacterLayer[]; play?: MontagePlay; } {
	const base = motion.open && clips.has( GATE_CLIP_OPEN ) ? GATE_CLIP_OPEN : GATE_CLIP_SHUT;
	if ( !motion.transition || !clips.has( motion.transition ) ) return { base, layers: [] };
	const age = Math.max( 0, seconds - motion.started );
	return {
		base,
		layers: oneShotLayers( motion.transition, base, age, duration, GATE_BLEND_SECONDS )
			.filter( layer => layer.lane === "event" ),
		play: oneShotPlays( motion.started, duration, GATE_BLEND_SECONDS ).event
	};
}
