/*
===========================================================================

presentation-poses.ts - the frame's drawn poses, resolved once

Unreal ticks movement before attached components and particles read the
body, so nothing attached ever reads last frame's body. This stage is
that tick for the port's presenter: after the action phase (the
navigation-hold decision reads its waiting and active casts) and before
presentation-events and actor-motion, every presented character's drawn
pose is resolved exactly once - the presenter pose and the navigation
hold's release, rebind or carry - and published as a map. Effects,
sockets, damage anchors and the actors themselves then all read the
same pose. The pose's angle stays the presenter's; a caster's tracked
yaw (8DC440 castFacing) is applied by actor-motion on top, as it
already overrides the angle of a held pose.

heldPoses is the same frame's hold as the effects read it, before
actor-motion takes this frame's navigation hold (characters.ts
prepareEvents).

===========================================================================
*/
import { STALL_TITLE_MODE } from "@/engine/foundation/gameplay/interaction-approach";
import { castAnimating } from "@/engine/foundation/animation/auxiliary-motion";
import type { CastState, GameplayState, MovementPath, Pose, VitalState } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import type { CharacterPresentationState } from "./internal/character-state";

// Appearance state words: life (LIFE_DEAD when dead), body visual, title mode.
const APPEARANCE_LIFE = 0;
const APPEARANCE_BODY_VISUAL = 2;
const APPEARANCE_TITLE_MODE = 6;
const LIFE_DEAD = 2;
// The action mask bit that lets a cast hold the last drawn pose.
const ACTION_MASK_CAST_HOLD = 0x200;
// One full turn in the wire's yaw units.
const YAW_TURN = 65536;

/*
================
DrawnPosesFrame

Everything the resolution reads: the presented set and the frame's
indexes, the per-actor presentation states (their navigation holds are
resolved, and released or rebound, here), and the action phase's
waiting and active casts.
================
*/
/*
================
holdSurvivesRevision

Whether a navigation hold outlives a new movement revision: only a
stationary one, the heading-only 0xB2F5 a chained cast sends at the
settled server point (#1233). A correction that moves the actor ends
the hold, as the native B2F5 handler (775B50) writes the wire position
to the mover: absorbing it while a cast animated let a unique that
casts back to back (the Tiger Girl, BR-261127-0952-B0CA) stand at its
old drawn spot, unturned, then jump metres when the hold finally ended.
================
*/
export function holdSurvivesRevision( hold: Pose, pose: Pose, moving: boolean ): boolean {
	return !moving && hold.regionId === pose.regionId && hold.x === pose.x && hold.y === pose.y &&
		hold.z === pose.z;
}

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

export interface DrawnPosesFrame {
	readonly selected: readonly EntityState[];
	readonly gameplay: GameplayState | null;
	readonly seconds: number;
	readonly logicalPose: ( entity: EntityState ) => Pose;
	readonly localMover: ( gid: number ) => boolean;
	readonly states: Map<number, CharacterPresentationState>;
	readonly vitalsByGid: ReadonlyMap<number, VitalState>;
	readonly health: { dead( gid: number ): boolean; } | undefined;
	// The action phase's pending deaths: a death whose hit lands in this
	// frame's events still glides this frame and settles the next;
	// presentation-events recomputes the set after its hits for
	// actor-motion's own death state.
	readonly pendingDeaths: ReadonlySet<number>;
	// The targets whose knockback hit has not landed yet, and the owner that
	// holds them there and plays their recoil from the hit (8D5440).
	readonly pendingKnockbacks: ReadonlySet<number>;
	readonly knockbacks: {
		pose(
			gid: number,
			path: MovementPath | undefined,
			pending: boolean,
			seconds: number,
			drawn: Pose
		): Pose | undefined;
	};
	readonly statusOwner: {
		view( gid: number, mask: number, bodyVisual: number ): { readonly poseLocked: boolean; };
	};
	readonly posePresentation: {
		pose( gid: number, native: Pose, seconds: number, settledTranslation: boolean ): Pose;
		carry( gid: number, pose: Pose ): void;
	};
}

/*
================
authorityDead

Whether the wire says the character is dead: its appearance state's
death word, or without one its hit points.
================
*/
function authorityDead( entity: EntityState, frame: DrawnPosesFrame ): boolean {
	const state = entity.appearanceState?.[APPEARANCE_LIFE];
	if ( state !== undefined ) return state === LIFE_DEAD;
	return frame.vitalsByGid.get( entity.gid )?.hp === 0;
}

/*
================
requestedMoving

Whether the character's newest movement asks it to move: a frozen pose
(a status lock) or a stall stands still whatever the wire says.
================
*/
function requestedMoving( entity: EntityState, frame: DrawnPosesFrame, dead: boolean ): boolean {
	const local = frame.localMover( entity.gid );
	const moving = (local ? frame.gameplay?.moving : entity.moving) ?? false;
	const statusMask = frame.vitalsByGid.get( entity.gid )?.abnormal ?? 0;
	const bodyVisual = entity.appearanceState?.[APPEARANCE_BODY_VISUAL] ?? 0;
	if ( frame.statusOwner.view( entity.gid, statusMask, bodyVisual ).poseLocked ) return false;
	if ( !dead && entity.appearanceState?.[APPEARANCE_TITLE_MODE] === STALL_TITLE_MODE ) return false;
	return moving;
}

/*
================
settleHold

P0.2 lane B, the hold's state transition, apart from the frame's pose
sampling: it runs only when its inputs changed (a displacement, a death,
a ride, a new movement revision). The pose the release draws instead, or
undefined when the hold stays or simply ends.

8DD550 drives skill travel through 8797C0 and 86D5C0 even after state 9
exits: its position owner is not the walk hold, so a displacement, a
death or a ride ends it.
================
*/
function settleHold( entity: EntityState, frame: DrawnPosesFrame, state: CharacterPresentationState, dead: boolean ) {
	const hold = state.navigationHold!, local = frame.localMover( entity.gid ), gameplay = frame.gameplay;
	const revision = (local ? gameplay?.movementRevision : entity.movementRevision) ?? 0;
	const displaced = (local ? gameplay?.movementPath : entity.movementPath)?.displacement === true ||
		(local ? gameplay?.movementTransition : entity.movementTransition)?.reason === "displacement";
	if ( displaced || dead || entity.mountedOn ) {
		state.navigationHold = undefined;
		return undefined;
	}
	if ( hold.revision === revision ) {
		// A leg can also finish after WAIT, without a new movement revision.
		if (
			entity.kind === "monster" && entity.moving === false &&
			(hold.pose.regionId !== entity.regionId || hold.pose.x !== entity.x ||
				hold.pose.y !== entity.y || hold.pose.z !== entity.z)
		) {
			const stop = frame.logicalPose( entity );
			hold.pose = stop;
			hold.logical = stop;
		}
		return undefined;
	}
	const nativePose = frame.logicalPose( entity );
	// A stationary heading correction (0xB2F5 before the next cast in a
	// chain) bumps movementRevision without moving the settled server
	// position. Rebind the hold so the body does not decay to the server
	// pose and leave ground cast VFX behind at the hold.
	if ( holdSurvivesRevision( hold.logical, nativePose, requestedMoving( entity, frame, dead ) ) ) {
		hold.revision = revision;
		hold.logical = { ...nativePose };
		return undefined;
	}
	// Native stops the walk at WAIT and has one pose; the port's logical
	// walk may have moved on under the hold. A new walk releases it from
	// the held pose at walking speed (posePresentation.carry): jumping
	// there in one frame read as the camera height snapping on a slope.
	frame.posePresentation.carry( entity.gid, hold.pose );
	state.navigationHold = undefined;
	return frame.posePresentation.pose( entity.gid, nativePose, frame.seconds, false );
}

/*
================
drawnPose

P0.2 lane C, the display sample: the presenter's pose at the frame
clock, released or rebound by the hold's transition, recoiling from a
landed knockback, frozen by a standing hold.
================
*/
function drawnPose( entity: EntityState, frame: DrawnPosesFrame ): Pose {
	// Wire death retires targeting immediately; the native result vector
	// starts death presentation only when its hit is applied.
	const gid = entity.gid, presenter = frame.posePresentation;
	const dead = (authorityDead( entity, frame ) || !!frame.health?.dead( gid )) && !frame.pendingDeaths.has( gid );
	let pose = presenter.pose( gid, frame.logicalPose( entity ), frame.seconds, dead && entity.moving === false );
	const state = frame.states.get( gid );
	if ( state?.navigationHold ) pose = settleHold( entity, frame, state, dead ) ?? pose;
	// A struck character's recoil starts when its hit lands, not when the
	// result arrived (knockback-presentation.ts). The local player keeps
	// the main-thread mover's own displacement.
	if ( !frame.localMover( gid ) ) {
		const pending = frame.pendingKnockbacks.has( gid );
		pose = frame.knockbacks.pose( gid, entity.movementPath, pending, frame.seconds, pose ) ?? pose;
	}
	// The hold freezes XYZ; the yaw keeps tracking the cast target in
	// actor-motion (8DC440 castFacing overrides it).
	if ( state?.navigationHold ) return { ...state.navigationHold.pose, angle: pose.angle };
	return pose;
}

/*
================
resolveDrawnPoses

One drawn pose per presented character, presenter first: the sampled
pose at the frame clock, then the navigation hold over it. A hold the
walk left behind releases through the presenter's carry, so the body
recovers from the held pose at walking speed instead of jumping. drawn
is the caller's map, refilled each frame. A ground item has none: it is
drawn where its entity lies (actor-appearance.ts groundActor), and every
reader falls back to the logical pose.
================
*/
export function resolveDrawnPoses( frame: DrawnPosesFrame, drawn = new Map<number, Pose>() ): Map<number, Pose> {
	drawn.clear();
	for ( let entityIndex = 0, entityList = frame.selected; entityIndex < entityList.length; entityIndex++ ) {
		const entity = entityList[entityIndex]!;
		if ( entity.groundItem ) continue;
		drawn.set( entity.gid, drawnPose( entity, frame ) );
	}
	return drawn;
}
/*
================
HeldPoseFrame

The frame state the hold rule reads; gameplay is the action phase's.
================
*/
export interface HeldPoseFrame {
	readonly entities: readonly EntityState[];
	readonly gameplay: GameplayState | null;
	readonly states: ReadonlyMap<number, CharacterPresentationState>;
	readonly index: {
		readonly entitiesByGid: ReadonlyMap<number, EntityState>;
		readonly vitalsByGid: ReadonlyMap<number, VitalState>;
		readonly castByActor: ReadonlyMap<number, CastState>;
	};
	readonly actions: {
		readonly actionLayersByActor: ReadonlyMap<number, readonly unknown[]>;
		readonly waitingActors: ReadonlySet<number>;
	};
	readonly samples: Pick<DrawnPosesFrame, "localMover" | "logicalPose">;
	readonly health: { dead( gid: number ): boolean; } | undefined;
	readonly asleep: ( gid: number ) => boolean;
}

/*
================
heldDead
================
*/
function heldDead( frame: HeldPoseFrame, gid: number, entity: EntityState | undefined ) {
	const state = entity?.appearanceState?.[APPEARANCE_LIFE];
	const lifeless = state !== undefined ? state === LIFE_DEAD : frame.index.vitalsByGid.get( gid )?.hp === 0;
	return lifeless || !!frame.health?.dead( gid );
}

/*
================
heldPose

The pose one character's effects anchor on, or undefined when it holds
none.
================
*/
function heldPose( frame: HeldPoseFrame, gid: number ) {
	const { gameplay, index, actions, samples } = frame;
	const state = frame.states.get( gid ), entity = index.entitiesByGid.get( gid ), local = samples.localMover( gid );
	const movementRevision = (local ? gameplay?.movementRevision : entity?.movementRevision) ?? 0;
	const displaced = (local ? gameplay?.movementPath : entity?.movementPath)?.displacement === true ||
		(local ? gameplay?.movementTransition : entity?.movementTransition)?.reason === "displacement";
	const lifeless = heldDead( frame, gid, entity );
	const cast = index.castByActor.get( gid );
	const activeCast = castAnimating( cast, actions.actionLayersByActor.get( gid )?.length ?? 0 );
	const waiting = !lifeless && actions.waitingActors.has( gid );
	const moving = local ? gameplay?.moving : entity?.moving;
	if ( state?.navigationHold ) {
		if ( displaced || lifeless || entity?.mountedOn ) return undefined;
		if ( state.navigationHold.revision === movementRevision ) return state.navigationHold.pose;
		const pose = entity ? samples.logicalPose( entity ) : undefined;
		return pose && holdSurvivesRevision( state.navigationHold.logical, pose, !!moving ) ?
			state.navigationHold.pose :
			undefined;
	}
	if ( !state?.lastDrawnPose || !cast || !entity || cast.cancelledAtMs !== undefined ) return undefined;
	if ( lifeless || entity.mountedOn || ((state.actionMask ?? 0) & ACTION_MASK_CAST_HOLD) === 0 ) return undefined;
	if ( moving || displaced || !state.actionInput?.requestedMoving ) return undefined;
	return waiting || activeCast ?
		castStopAnchor( entity, samples.logicalPose( entity ), state.lastDrawnPose ) :
		undefined;
}

/*
================
heldPoses

The frame's held poses: every awake entity, then every character state the
entities did not name.
================
*/
export function heldPoses( frame: HeldPoseFrame ): Map<number, Pose> {
	const held = new Map<number, Pose>();
	for ( let i = 0; i < frame.entities.length; i++ ) {
		const gid = frame.entities[i]!.gid;
		if ( frame.asleep( gid ) ) continue;
		const pose = heldPose( frame, gid );
		if ( pose ) held.set( gid, pose );
	}
	for ( const gid of frame.states.keys() ) {
		if ( held.has( gid ) ) continue;
		const pose = heldPose( frame, gid );
		if ( pose ) held.set( gid, pose );
	}
	return held;
}

/*
================
castYaw

The yaw a cast left on the body (actor-motion's cast facing, or the turn
back from it), as last frame drew it; see castYaw in presentation-events.
================
*/
export function castYaw( states: ReadonlyMap<number, CharacterPresentationState>, gid: number ) {
	const state = states.get( gid );
	const angle = state?.castFacing?.angle ?? state?.castYawRelease?.angle;
	return angle === undefined ? undefined : Math.round( angle ) % YAW_TURN;
}
