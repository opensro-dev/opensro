/*
===========================================================================

actor-values.ts - a rebuilt actor's value objects, carried while they hold

A published actor is frozen and keeps every object it references unchanged
(actor-advance.ts). Only the row's last source object itself, republished
with a clock entry, is copied for its clocks alone (actor-snapshots.ts);
any other actor is validated and copied in full. Carrying a held value's
object forward is what lets a rebuilt actor stay one a later frame can
republish, and keeps the renderer's full copy cheap in what it allocates:
a decision that changes nothing (most decides of a crowd member, of a
walker between path samples, of a held tint) rebuilds the actor, so
actor-advance hands each value object through here: the last actor's
object while the value holds, the new one once it changes.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";

/*
================
carriedPose
================
*/
export function carriedPose(
	previous: CharacterActor["pose"] | undefined,
	next: CharacterActor["pose"]
): CharacterActor["pose"] {
	return previous && previous.regionId === next.regionId && previous.x === next.x && previous.y === next.y &&
			previous.z === next.z && previous.yaw === next.yaw ?
		previous :
		next;
}

/*
================
carriedLod
================
*/
export function carriedLod(
	previous: CharacterActor["animationLod"],
	next: NonNullable<CharacterActor["animationLod"]>
): NonNullable<CharacterActor["animationLod"]> {
	return previous && previous.fraction === next.fraction && previous.crowded === next.crowded &&
			previous.local === next.local && previous.optional === next.optional ?
		previous :
		next;
}

/*
================
carriedTint
================
*/
export function carriedTint(
	previous: CharacterActor["materialTint"],
	next: CharacterActor["materialTint"]
): CharacterActor["materialTint"] {
	return previous && next && previous[0] === next[0] && previous[1] === next[1] && previous[2] === next[2] ?
		previous :
		next;
}
