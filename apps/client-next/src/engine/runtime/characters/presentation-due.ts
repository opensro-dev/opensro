/*
===========================================================================

presentation-due.ts - when an entity's motion must be decided again

actor-motion.ts decides an actor's layers from its inputs every frame. A
standing entity whose inputs did not change decides the same thing every
frame: its last steady decision (MotionRetained) holds, and only advance
(the clocks, sounds and published actor) runs. actor-appearance.ts
resolves its resource and dress the same way (AppearanceRetained). This
module is the rule for both: work again unless a steady result from the
previous frame exists and every input it was taken from is the same
(MotionStamp, AppearanceStamp). It holds no state.

===========================================================================
*/
import type {
	AppearanceRetained,
	AppearanceStamp,
	KeptRecord,
	MotionRetained,
	MotionStamp,
	PresentationDue,
	RecordStamp
} from "./internal/presentation-retention";
import type { EntityState } from "@/engine/contracts/world";
import { ENTITY_MOTION_FIELDS, ENTITY_POSE_FIELDS, sameFieldsExcept } from "@/engine/foundation/world/record-identity";
// The entity field groups (record-identity.ts) as sets: sameFieldsExcept
// tests membership once per field, and these two compares run per actor
// per frame below (510 -> 300 ns per call, measured 2026-12-08).
export const ENTITY_MOTION_FIELD_SET: ReadonlySet<string> = new Set( Object.keys( ENTITY_MOTION_FIELDS ) );
export const ENTITY_POSE_FIELD_SET: ReadonlySet<string> = new Set( Object.keys( ENTITY_POSE_FIELDS ) );

/*
================
sameUnplacedRecord

Every term of sameRecordStamp but the drawn pose (region, position, yaw).
================
*/
function sameUnplacedRecord( a: RecordStamp, b: RecordStamp ): boolean {
	return a.resolved === b.resolved && a.manifest === b.manifest && a.localGid === b.localGid &&
		a.shadowSize === b.shadowSize && a.bloodEffects === b.bloodEffects && a.appearance === b.appearance &&
		a.fraction === b.fraction && a.crowded === b.crowded && a.optional === b.optional &&
		a.height === b.height && a.petResolve === b.petResolve && a.modifierId === b.modifierId &&
		a.clip === b.clip && a.looping === b.looping && a.armedIdle === b.armedIdle && a.seat === b.seat &&
		a.authorityDead === b.authorityDead && sameFieldsExcept( a.entity, b.entity, ENTITY_POSE_FIELD_SET );
}

/*
================
samePlacement
================
*/
function samePlacement( a: RecordStamp, b: RecordStamp ): boolean {
	return a.regionId === b.regionId && a.x === b.x && a.y === b.y && a.z === b.z && a.yaw === b.yaw;
}

/*
================
sameAppearanceEntity

Whether two entity records are the same appearance input: one object, or
two with the same fields whose values are identical but for motion
(ENTITY_MOTION_FIELDS, record-identity.ts). A moving entity is a new record every update and a new
copy every frame, so identity alone made every walker resolve its dress
again each frame. Every other field is compared, including ones added
later; the world keeps unchanged parts' objects (record-identity.ts).
================
*/
export function sameAppearanceEntity( a: EntityState, b: EntityState ): boolean {
	return sameFieldsExcept( a, b, ENTITY_MOTION_FIELD_SET );
}

/*
================
sameMotionStamp

Every term compared by value or identity. The entity is compared but for
its pose sample (ENTITY_POSE_FIELDS, record-identity.ts), which a reused
decision takes again each frame: a walker is a new record every update
and a new drawn copy every frame, and identity alone made every mover
decide again, and publish a full copy, each frame.
================
*/
export function sameMotionStamp( a: MotionStamp, b: MotionStamp ): boolean {
	return sameFieldsExcept( a.entity, b.entity, ENTITY_POSE_FIELD_SET ) && a.glb === b.glb &&
		a.codename === b.codename &&
		a.clips === b.clips &&
		a.clipFacts === b.clipFacts && a.animationStates === b.animationStates && a.commit === b.commit &&
		a.manifest === b.manifest && a.hpZero === b.hpZero && a.abnormal === b.abnormal &&
		a.healthDead === b.healthDead && a.pendingDeath === b.pendingDeath && a.hitToken === b.hitToken &&
		a.cast === b.cast && a.waiting === b.waiting && a.actionLayers === b.actionLayers &&
		a.hostMotions === b.hostMotions && a.stance === b.stance && a.posture === b.posture && a.idle === b.idle &&
		a.gate === b.gate &&
		a.poseMoving === b.poseMoving && a.weaponSet === b.weaponSet && a.armed === b.armed && a.local === b.local;
}

/*
================
motionDue

The production rule: decide again unless the previous frame's steady
decision exists and was taken from the same inputs.
================
*/
export function motionDue( retained: MotionRetained | undefined, stamp: MotionStamp | undefined ): boolean {
	return !retained || !stamp || !sameMotionStamp( retained.stamp, stamp );
}

/*
================
sameAppearanceStamp

Every term compared by value or identity, none skipped.
================
*/
export function sameAppearanceStamp( a: AppearanceStamp, b: AppearanceStamp ): boolean {
	return sameAppearanceEntity( a.entity, b.entity ) && a.manifest === b.manifest && a.resource === b.resource &&
		a.disguise === b.disguise && a.skin === b.skin && a.local === b.local && a.weaponHidden === b.weaponHidden &&
		a.emoteHidden === b.emoteHidden && a.dead === b.dead && a.fortressIndex === b.fortressIndex &&
		a.localTeam === b.localTeam && a.normalFortressClothes === b.normalFortressClothes &&
		a.fortress === b.fortress && a.social === b.social && a.serverName === b.serverName &&
		a.enchantSparks === b.enchantSparks && a.jobSuitHidesArmor === b.jobSuitHidesArmor &&
		a.moonlitThiefSuit === b.moonlitThiefSuit && a.weaponLights === b.weaponLights;
}

/*
================
appearanceDue

The production rule for resolve, as motionDue is for decide.
================
*/
export function appearanceDue(
	retained: AppearanceRetained | undefined,
	stamp: AppearanceStamp | undefined
): boolean {
	return !retained || !stamp || !sameAppearanceStamp( retained.stamp, stamp );
}

/*
================
sameRecordStamp

Every term compared by value or identity, none skipped.
================
*/
export function sameRecordStamp( a: RecordStamp, b: RecordStamp ): boolean {
	return sameUnplacedRecord( a, b ) && samePlacement( a, b );
}

/*
================
recordDue

The production rule for the published actor, as motionDue is for decide.
================
*/
export function recordDue( kept: KeptRecord | undefined, stamp: RecordStamp | undefined ): boolean {
	return !kept || !stamp || !sameRecordStamp( kept.stamp, stamp );
}

/*
================
recordMoved

The production rule for a moved steady actor: a kept actor whose stamp
differs from this frame's in the drawn pose alone.
================
*/
export function recordMoved( kept: KeptRecord | undefined, stamp: RecordStamp | undefined ): boolean {
	return !!kept && !!stamp && sameUnplacedRecord( kept.stamp, stamp ) && !samePlacement( kept.stamp, stamp );
}

// The production rules, one frozen set for the presenter's lifetime.
export const PRESENTATION_DUE: PresentationDue = Object.freeze( {
	appearance: appearanceDue,
	motion: motionDue,
	record: recordDue,
	moved: recordMoved
} );
