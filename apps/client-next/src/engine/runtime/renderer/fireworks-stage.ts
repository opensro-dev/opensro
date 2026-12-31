/*
===========================================================================

fireworks-stage.ts - the show the renderer draws, frame by frame

Port-only, custom (SRO_FIREWORKS). Holds the show standing now and turns
it into the frame's shells, lights and camera for the device's firework
passes (device/fireworks.ts). Between shows it holds nothing.

===========================================================================
*/

import type { FireworksShown } from "@/engine/contracts/fireworks";
import { createShellFrames, createStarTable, type StarTable, UNIT } from "@/engine/foundation/fireworks/shells";
import { buildShow } from "@/engine/foundation/fireworks/show";
import { fireworksView } from "@/engine/foundation/fireworks/view";
import { prepareViewFrustum, visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import type { FireworksFrame, PreparedWorld } from "./internal/gpu-contract";

// The share of the stars a phone draws.
const PHONE_DENSITY = 0.45;
// The kinds whose stars one frame makes, before a session's first show: all
// fifty are there in a third of a second, long before the first burst.
const KINDS_A_FRAME = 3;

/*
================
createFireworksStage
================
*/
export function createFireworksStage( phone: boolean ) {
	let shown: FireworksShown | null = null;
	let table: StarTable | null = null;
	let making: ReturnType<typeof createStarTable> | null = null;
	let built: {
		readonly seed: number;
		readonly facing: number;
		readonly frames: ReturnType<typeof createShellFrames>;
	} | null = null;

	/*
	================
	tableNow

	The star table, or null while it is being made.
	================
	*/
	function tableNow() {
		if ( table ) return table;
		table = (making ??= createStarTable()).step( KINDS_A_FRAME );
		if ( table ) making = null;
		return table;
	}

	/*
	================
	framesOf
	================
	*/
	function framesOf( table: StarTable, { show: { seed }, facing }: FireworksShown ) {
		if ( built?.seed !== seed || built.facing !== facing ) {
			built = { seed, facing, frames: createShellFrames( table, buildShow( seed, facing ) ) };
		}
		return built.frames;
	}

	return {
		/*
		================
		set
		================
		*/
		set( value: FireworksShown | null ) {
			shown = value;
			if ( !value ) built = null;
		},
		/*
		================
		stars

		The star table the device uploads once, with the first frame.
		================
		*/
		stars: () => table!.stars,
		/*
		================
		frame

		The show over a prepared world, or null without one or before its
		stars are made.
		================
		*/
		frame( scene: PreparedWorld, width: number, height: number ): FireworksFrame | null {
			const stars = shown && tableNow();
			if ( !shown || !stars ) return null;
			const { show, seconds, night } = shown;
			const [x, z] = regionRelativeXZ( scene.originRegion, show );
			const planes = prepareViewFrustum( scene.matrix );
			const shells = framesOf( stars, shown ).frame( seconds, {
				middle: [ x, show.y, z ],
				density: phone ? PHONE_DENSITY : 1,
				visible: ( x, y, z, radius ) => visibleFrustumSphere( planes, x, y, z, radius )
			} );
			return {
				...fireworksView( scene.camera, scene.matrix, width, height ),
				...shells,
				matrix: scene.matrix,
				width,
				height,
				unit: UNIT,
				time: seconds,
				night
			};
		}
	};
}
