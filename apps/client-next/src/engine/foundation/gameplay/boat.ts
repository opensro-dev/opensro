/*
===========================================================================
boat.ts - ferry rental and water-plane picking (port-only, not native)
===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { GroundPickQuery } from "@/engine/contracts/navigation";
import { normalizeRegionXZ, regionRelativeXZ } from "@/engine/foundation/world/world-space";

export const HIRE_BOAT = 0xfffffffe;
export const RETURN_BOAT = 0xffffffff;

// Both sides of the two Yellow River crossings. The server verifies the
// selected ferryman, distance, ownership and available water before charging.
export function boatOffer( ref: number | undefined, owned: boolean, otherFerryHire: boolean ) {
	switch ( ref ) {
		case 2011:
		case 2119:
		case 2056:
		case 2120:
			return owned ? "Launch my boat (250 gold)" : "Buy a boat (500 gold)";
		default:
			return otherFerryHire ? "Hire a boat (500 gold)" : undefined;
	}
}

/*
================
boatDestination

The ray is in the renderer's region frame. Limit a distant click to one
leg. The server clips that leg against submerged terrain and obstacles.
================
*/
export function boatDestination( pose: Pose, query: GroundPickQuery ): Pose | null {
	const { start, delta } = query.ray;
	const t = (pose.y - start[1]!) / delta[1]!;
	if ( !(delta[1]! < 0 && t >= 0 && Number.isFinite( t )) ) return null;
	const [x, z] = regionRelativeXZ( query.originRegion, pose );
	const dx = start[0]! + t * delta[0]! - x, dz = start[2]! + t * delta[2]! - z;
	const distance = Math.hypot( dx, dz );
	if ( !(distance >= 2 && Number.isFinite( distance )) ) return null;
	const scale = Math.min( 1, 990 / distance );
	return { ...pose, ...normalizeRegionXZ( query.originRegion, x + dx * scale, z + dz * scale ) };
}
