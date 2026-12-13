/*
===========================================================================

cast-stop-anchor.ts - shared position for the casting body and ground effects

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";

/*
================
castStopAnchor

A remote monster can arrive and cast in one delivery. Holding the last
interpolated frame then strands the monster at its old position until
another walk. Use the confirmed stop for both the actor and ground FX.
Players keep their predicted walk anchor.
================
*/
export function castStopAnchor( entity: EntityState, logical: Pose, previous: Pose ): Pose {
	return entity.kind === "monster" && entity.moving === false ? logical : previous;
}
