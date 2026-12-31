import type { CharacterActor } from "@/engine/contracts/character";
import type { ModelResource } from "./character-types";

// A remote crowd can share the original skinned mesh and palettes. Keep
// individual solvers for the local player, previews and unskinned cloth.
export function sharedCloth( plan: ModelResource["plan"], actor: CharacterActor ): boolean {
	const lod = actor.animationLod;
	return plan.cloth && plan.skinnable && !!lod?.crowded && lod.local === false;
}
