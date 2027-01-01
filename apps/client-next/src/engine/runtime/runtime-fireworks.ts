/*
===========================================================================

runtime-fireworks.ts - which firework show the player is at now

Port-only, custom (SRO_FIREWORKS). Of the shows the server says are
burning it picks the nearest in range and says where its clock stands and
how dark the scene is for it; the renderer draws that and the audio owner
plays it. A player who switched the shows off (Experimental) gets none.

===========================================================================
*/

import type { FireworkShow, FireworksShown } from "@/engine/contracts/fireworks";
import type { GameplayState } from "@/engine/contracts/gameplay";
import {
	FIREWORK_DRAWN_RANGE,
	FIREWORK_SHOW_MS,
	showNearness,
	showNight,
	showSeconds
} from "@/engine/foundation/fireworks/scene";
import { planeKindOf } from "@/engine/foundation/world/plane";
import { planarDistance } from "@/engine/foundation/world/world-space";

const MS_PER_SECOND = 1000;

/*
================
createRuntimeFireworks
================
*/
export function createRuntimeFireworks() {
	let enabled = true;
	// The show the player is at, and the way they looked when it began.
	let at: { readonly id: number; readonly seed: number; readonly facing: number; } | null = null;
	return {
		/*
		================
		enable
		================
		*/
		enable( value: boolean ) {
			enabled = value;
		},
		/*
		================
		shown

		nowMs is the simulation clock's, yaw the camera's now.
		================
		*/
		shown(
			game: GameplayState | null | undefined,
			nowMs: number,
			yaw = 0
		): FireworksShown | null {
			const pose = game?.pose;
			if ( !enabled || !pose || !game.fireworks?.length || planeKindOf( pose.regionId ) === "cave" ) return null;
			let nearest: FireworkShow | null = null, distance = FIREWORK_DRAWN_RANGE;
			for ( const show of game.fireworks ) {
				const away = planarDistance( pose, show ), age = nowMs - show.startMs;
				if ( age < 0 || age >= FIREWORK_SHOW_MS || away >= distance ) continue;
				nearest = show;
				distance = away;
			}
			if ( !nearest ) return null;
			// The camera looks back along its yaw (world-camera.ts).
			if ( at?.id !== nearest.id || at.seed !== nearest.seed ) {
				at = { id: nearest.id, seed: nearest.seed, facing: yaw + Math.PI };
			}
			const elapsed = (nowMs - nearest.startMs) / MS_PER_SECOND, nearness = showNearness( distance );
			return {
				show: nearest,
				seconds: showSeconds( elapsed ),
				facing: at.facing,
				night: showNight( elapsed, nearness ),
				nearness
			};
		}
	};
}
