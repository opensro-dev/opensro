/*
===========================================================================

presentation-view.ts - which characters the presentation may leave asleep

Owner ruling 2026-12-08: nothing outside the camera costs CPU, GPU or
sound. The renderer culls by the view it draws, but the presentation
runs before it and used to decide, advance, sound and publish every
fighter, in view or not; a fight behind the camera cost as much as one
in front (teamfight-away census: actors present 0.417 ms of 0.368 in
view). Port-only, not native: the original animates every live model.

The test uses the last main frame's view (the renderer's), since this
frame's camera is placed after the presentation step. A character is
asleep when its last culling sphere, widened by a margin that grows
with its distance from the camera, misses every view of that frame: the
margin covers the camera turning or moving between two frames, so a
character entering the view is presented the frame before it is drawn.
An asleep character keeps its last published actor and clocks: no
decide, no advance, no sound, no particles.

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import type { PresentationView } from "@/engine/contracts/runtime";
import { visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import type { LodPoint } from "@/engine/foundation/animation/entity-lod";
import { nativeEntityDistance } from "@/engine/foundation/animation/entity-lod";

// The least widening of a sphere, in world units (a character stands
// about 18 high): the camera moving between two frames.
const MARGIN_UNITS = 60;
// The widening per unit of camera distance: a camera turning up to
// about 14 degrees between two frames still meets the character.
const MARGIN_PER_DISTANCE = 0.25;
// The entity kinds that are drawn bodies; every other row (ground items,
// skill objects, structures, booths) is presented as before.
const SLEEPING_KINDS: ReadonlySet<string> = new Set( [ "player", "monster", "npc", "cos" ] );

/*
================
viewMisses

Whether entity's sphere of radius, widened, misses every frustum of view.
================
*/
function viewMisses( view: PresentationView, camera: LodPoint | null, entity: EntityState, radius: number ): boolean {
	const distance = camera ? nativeEntityDistance( camera, entity ) : 0;
	const reach = radius + MARGIN_UNITS + MARGIN_PER_DISTANCE * distance;
	const [x, z] = regionRelativeXZ( view.origin, entity );
	for ( const planes of view.frusta ) {
		if ( visibleFrustumSphere( planes, x, entity.y, z, reach ) ) return false;
	}
	return true;
}

/*
================
createPresentationView

begin takes the frame's view once; asleep answers per entity. Awake
whenever anything is unknown: no view, no frustum, a body the renderer
has not culled yet, the local player or what it rides.
================
*/
export function createPresentationView() {
	let view: PresentationView | null = null, camera: LodPoint | null = null;
	let localGid: number | undefined, localMount: number | undefined;
	return {
		/*
		================
		begin
		================
		*/
		begin(
			frameView: PresentationView | null,
			frameCamera: LodPoint | null,
			local: number | undefined,
			mount: number | undefined
		) {
			view = frameView?.frusta.length ? frameView : null;
			camera = frameCamera;
			localGid = local;
			localMount = mount;
		},
		/*
		================
		asleep
		================
		*/
		asleep( entity: EntityState ): boolean {
			if ( !view || !SLEEPING_KINDS.has( entity.kind ) ) return false;
			if ( entity.gid === localGid || entity.gid === localMount ) return false;
			const radius = view.radius( entity.gid );
			if ( radius === undefined ) return false;
			return viewMisses( view, camera, entity, radius );
		}
	};
}

export type PresentationViewGate = ReturnType<typeof createPresentationView>;
