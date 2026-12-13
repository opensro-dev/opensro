/*
===========================================================================

ground-rings.ts - the coloured ground rings under living entities

Port-only, custom. An entity whose reference names a ground ring
(EntityState.groundRing, the Enraged uniques' STR red and INT blue) has
it published to the world renderer at the pose it is drawn at this frame
(the presentation's drawn poses), so the ring stays centred under it,
moving or not, and inherits none of its skeleton. A dead entity's ring
is dropped. Publishes nothing while no entity wears one.

===========================================================================
*/
import type { Renderer } from "@/engine/contracts/runtime";
import type { GroundRing } from "@/engine/contracts/ground-ring";
import type { Pose } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";

/*
================
createGroundRings
================
*/
export function createGroundRings( renderer: Pick<Renderer, "setGroundRings"> ) {
	let published = false;
	/*
	================
	step

	Publish this frame's rings: every ring wearer drawn this frame at its
	drawn pose, unless its presentation state is dead.
	================
	*/
	function step(
		entities: readonly EntityState[],
		drawn: ReadonlyMap<number, Pose>,
		states: ReadonlyMap<number, { readonly dead?: boolean; }>
	) {
		const rings: GroundRing[] = [];
		for ( const entity of entities ) {
			const ring = entity.groundRing;
			if ( !ring ) continue;
			const pose = drawn.get( entity.gid );
			if ( !pose || states.get( entity.gid )?.dead ) continue;
			rings.push( {
				gid: entity.gid,
				pose: { regionId: pose.regionId, x: pose.x, y: pose.y, z: pose.z },
				slot: ring.slot,
				tint: ring.tint,
				size: ring.size
			} );
		}
		if ( !rings.length && !published ) return;
		published = rings.length > 0;
		renderer.setGroundRings( rings );
	}
	/*
	================
	clear
	================
	*/
	function clear() {
		if ( !published ) return;
		published = false;
		renderer.setGroundRings( [] );
	}
	return { step, clear };
}
