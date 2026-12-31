/*
===========================================================================

native-movement.ts - the native movement wire and the shared path model

Decoders for the v1.150 movement packets (0xB738 acknowledgement, 0x376F
speed channels) and the segment model both the local and the remote movers
sample, so predicted and received movement share one set of transitions.

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import { planeKindOf } from "@/engine/foundation/world/plane";
import {
	planarDistance,
	REGION_SIZE,
	sameCoordinateSpace,
	sectorX,
	sectorY,
	worldDelta
} from "@/engine/foundation/world/world-space";
import { viewOf } from "@/engine/foundation/binary/byte-view";

// World units per region side; region-local x/z span [0, REGION_SIZE).
export { REGION_SIZE };
// Heading words per full turn on the movement wire.
export const HEADING_SCALE = 65535;
// Protocol 11 (#1744): the source block carries x/y/z as f32 after the
// region word - SOURCE_WORD_BYTES is the whole block past its flag byte.
// The retail parser (CPSMission_OnSkillNavResponse0xB738, 0x776200) read
// x/z as i16 words divided by 10.0, a +-3276.7 range the tomb floors
// overflow; the port's wire widened instead of omitting the block.
const SOURCE_WORD_BYTES = 14;
const DESTINATION_MODE = 1;
const ANGULAR_MODE = 0;
// The movement states of 0x3122 channel 1; 3 is running.
const STAND_MODE = 0;
const WALK_MODE = 2;
const SEATED_MODE = 4;

/*
================
validMovementSpeed

A speed channel is any finite non-negative rate. Zero is authored data: a
stationary monster (MOB_OA_DESERTTRUNKZ walks and runs at 0) keeps 0 under
every slowing status, and CPSMission_OnEntitySpeedUpdate0x376F (775E40)
stores the floats at mover +0x654/+0x658 without a check.
================
*/
export function validMovementSpeed( speed: number ) {
	return Number.isFinite( speed ) && speed >= 0;
}

/*
================
movementDuration

Milliseconds to cover distance at speed. The native mover advances by
speed times the frame delta, so at speed 0 it makes no progress: the leg
holds where it is (unbounded duration) until a later speed resumes it.
================
*/
export function movementDuration( distance: number, speed: number ) {
	if ( !validMovementSpeed( speed ) ) throw new Error( "Invalid movement speed" );
	if ( !distance ) return 0;
	return speed ? distance / speed * 1000 : Infinity;
}

/*
================
decodeMovementSpeeds

775E40 reads exactly {GID, walk, run}; these are live channels, not a new
destination and not a movement acknowledgement.
================
*/
export function decodeMovementSpeeds( p: Uint8Array ) {
	if ( p.length !== 12 ) throw Error( "Invalid movement speed channels" );
	const v = viewOf( p ),
		gid = v.getUint32( 0, true ),
		walkSpeed = v.getFloat32( 4, true ),
		runSpeed = v.getFloat32( 8, true );
	if ( !gid || ![ walkSpeed, runSpeed ].every( validMovementSpeed ) ) {
		throw Error( "Invalid movement speed channels" );
	}
	return { gid, walkSpeed, runSpeed };
}

/*
================
movementSpeedTransition

Retimes the rest of a leg from the pose reached now: the remaining distance
at the new speed. A leg held at speed 0 resumes from where it stopped.
================
*/
export function movementSpeedTransition(
	segment: MovementSegment,
	previous: number,
	next: number,
	now: number
): MovementSegment {
	if ( !validMovementSpeed( previous ) ) throw Error( "Invalid movement speed" );
	const from = sampleMovement( segment, now );
	return { ...segment, from, start: now, duration: movementDuration( poseDistance( from, segment.to ), next ) };
}

/*
================
NativeMovement

One decoded 0xB738. kind names what the mover must do:

  - "destination": walk from -> to (mode 1, StartWaypointNavigation);
  - "direction": walk heading from `from` until blocked (mode 0 with the
    source block, CNavigationController_StartDirectMove 0x86D150);
  - "keep": mode 0 without the source block. The handler only enters action
    state 9 (and, for the local player, runs UpdateMovementHeading); the
    path in progress is left as it is.

The client never reads the angular flag byte: StartDirectMove runs for any
mode-0 acknowledgement that carries a source.
================
*/
export interface NativeMovement {
	readonly gid: number;
	readonly kind: "destination" | "direction" | "keep";
	readonly from: Pose;
	readonly to: Pose;
	readonly heading?: number;
}

/*
================
decodeNativeMovement

The 0xB738 acknowledgement, shared by remote motion and local
server-driven movement. The mode arms are the v1.150 parser's; the
source block is the protocol-11 form ([u16 region][f32 x][f32 y][f32 z],
#1744), longer than the retail i16 x10 block - a protocol-10 tab fails
the length check below and is refused at the door instead.
================
*/
export function decodeNativeMovement( p: Uint8Array, current: Pose ): NativeMovement {
	const v = viewOf( p );
	if ( p.length < 9 || p[4]! > DESTINATION_MODE ) throw new Error( "Invalid movement broadcast" );
	const angular = p[4] === ANGULAR_MODE, offset = angular ? 8 : 13;
	if ( p.length <= offset || p[offset]! > 1 || p.length !== offset + 1 + (p[offset] ? SOURCE_WORD_BYTES : 0) ) {
		throw new Error( "Invalid movement source block" );
	}
	const sourced = p[offset] === 1;
	const from = sourced ?
		{
			...current,
			regionId: v.getUint16( offset + 1, true ),
			x: v.getFloat32( offset + 3, true ),
			y: v.getFloat32( offset + 7, true ),
			z: v.getFloat32( offset + 11, true )
		} :
		current;
	if ( !Number.isFinite( from.y ) ) throw new Error( "Invalid movement height" );
	const gid = v.getUint32( 0, true );
	if ( angular ) {
		const heading = v.getUint16( 6, true );
		return sourced ?
			{ gid, kind: "direction", from, to: { ...from, angle: heading }, heading } :
			{ gid, kind: "keep", from, to: from };
	}
	const to = {
		...from,
		regionId: v.getUint16( 5, true ),
		x: v.getInt16( 7, true ),
		y: v.getInt16( 9, true ),
		z: v.getInt16( 11, true )
	};
	return { gid, kind: "destination", from, to: { ...to, angle: movementHeading( from, to ) } };
}

/*
================
poseDistance
================
*/
export function poseDistance( a: Pose, b: Pose ) {
	if ( !sameCoordinateSpace( a.regionId, b.regionId ) ) {
		throw new Error( "Dungeon transition requires teleport" );
	}
	return planarDistance( a, b );
}

/*
================
clientWalkingStep

CNavigationController::OnTick 86D6D0 uses the selected float speed and frame
elapsed time without the server mover's distance cap or component cutoff.
Waypoint arrival clamps the scalar distance before the stored direction is
multiplied; collision owns whether the candidate is accepted.
================
*/
export function clientWalkingStep(
	speed: number,
	elapsedSeconds: number,
	vector: readonly [number, number],
	remainingDistance = Infinity
) {
	let distance = Math.fround( Math.fround( speed ) * Math.fround( elapsedSeconds ) );
	const arrived = distance >= remainingDistance;
	if ( arrived ) distance = remainingDistance;
	const step: [number, number] = [
		Math.fround( Math.fround( vector[0] ) * distance ),
		Math.fround( Math.fround( vector[1] ) * distance )
	];
	return { step, arrived };
}

/*
================
clientPlanarDistance

878CE0 stores the horizontal squared length and square root as float32.
================
*/
export function clientPlanarDistance( delta: readonly [number, number] ) {
	const x = Math.fround( delta[0] ), z = Math.fround( delta[1] );
	return Math.fround( Math.sqrt( Math.fround( x * x + z * z ) ) );
}

/*
================
clientWalkingDirection

86CD60 normalizes the waypoint delta through 410890. 8791A0 converts that
stored vector to a float yaw; 86C960/8788C0 store sine and negative cosine.
The native circle constant is a float32 value promoted to double.
================
*/
// Native float32 constants, kept literal so this shared module owns no initialization work.
const CLIENT_DIRECTION_EPSILON = 0.0000009999999974752427;
const CLIENT_FULL_TURN = 6.2831854820251465;

export function clientWalkingDirection( delta: readonly [number, number], fallbackYaw = 0 ): readonly [number, number] {
	const x = Math.fround( delta[0] ), z = Math.fround( delta[1] );
	const length = clientPlanarDistance( [ x, z ] );
	const reciprocal = length > 0 ? Math.fround( 1 / length ) : 0;
	const nx = Math.fround( x * reciprocal ), nz = Math.fround( z * reciprocal );
	const normalizedLength = clientPlanarDistance( [ nx, nz ] );
	let yaw = Math.fround( fallbackYaw );
	if ( normalizedLength > CLIENT_DIRECTION_EPSILON ) {
		const angle = Math.fround( Math.acos( Math.fround( -nz / normalizedLength ) ) );
		yaw = nx >= 0 ? angle : Math.fround( CLIENT_FULL_TURN - angle );
	}
	return clientWalkingVector( yaw );
}

/*
================
clientWalkingVector

86C960/8788C0 stores the supplied float yaw directly for angular movement.
================
*/
export function clientWalkingVector( yaw: number ): readonly [number, number] {
	const angle = Math.fround( yaw );
	return [ Math.fround( Math.sin( angle ) ), Math.fround( -Math.cos( angle ) ) ];
}

/*
================
movementGait

Native movement mode 2 is walking; other modes use running speed.
================
*/
export function movementGait( mode: number | undefined ): "walk" | "run" {
	return mode === WALK_MODE ? "walk" : "run";
}

/*
================
isPosture

Sit and stand are postures, not gaits: 858450 writes the walk/run channel
(+0x660) for walk and run alone, so both leave it as it was.
================
*/
export function isPosture( mode: number ): boolean {
	return mode === STAND_MODE || mode === SEATED_MODE;
}

/*
================
gaitAfterPosture

The mode a mover holds after an 0x3122 movement state: a walker who sits down
and stands up again still walks. seated is the gait it sat down with.
================
*/
export function gaitAfterPosture( mode: number, previous: number | undefined, seated: number | undefined ) {
	const gait = previous === SEATED_MODE ? seated : previous;
	if ( mode === SEATED_MODE ) return { movementMode: mode, seatedGait: gait };
	return { movementMode: mode === STAND_MODE && gait === WALK_MODE ? WALK_MODE : mode, seatedGait: undefined };
}

/*
================
MovementSegment

Both local and remote motion use the same sampling and state transitions.
================
*/
export interface MovementSegment {
	from: Pose;
	to: Pose;
	start: number;
	duration: number;
}

/*
================
interpolateMovement
================
*/
export function interpolateMovement( from: Pose, to: Pose, t: number ): Pose {
	if ( !sameCoordinateSpace( from.regionId, to.regionId ) ) return from;
	if ( planeKindOf( from.regionId ) === "cave" ) {
		return {
			...to,
			x: from.x + (to.x - from.x) * t,
			y: from.y + (to.y - from.y) * t,
			z: from.z + (to.z - from.z) * t
		};
	}
	const wx = from.x + sectorX( from.regionId ) * REGION_SIZE,
		wz = from.z + sectorY( from.regionId ) * REGION_SIZE;
	const x = wx + (to.x + sectorX( to.regionId ) * REGION_SIZE - wx) * t,
		z = wz + (to.z + sectorY( to.regionId ) * REGION_SIZE - wz) * t;
	return {
		regionId: Math.floor( x / REGION_SIZE ) | (Math.floor( z / REGION_SIZE ) << 8),
		x: x % REGION_SIZE,
		y: from.y + (to.y - from.y) * t,
		z: z % REGION_SIZE,
		angle: to.angle
	};
}

/*
================
sampleMovement
================
*/
export function sampleMovement( segment: MovementSegment, now: number ): Pose {
	return interpolateMovement(
		segment.from,
		segment.to,
		segment.duration ? Math.max( 0, Math.min( 1, (now - segment.start) / segment.duration ) ) : 1
	);
}

/*
================
movementModeTransition

CICharactor_ApplyMovementMode (858450) only switches the navigation speed
channel (+0x660: 0 walk, 1 run) and restarts the move state; the remaining
path continues from where the mover is at the new channel's speed. Nothing
keeps an earlier arrival time, a receipt's included: the server re-times its
own segment from its live point the same way (applyMotionCode). Stand and
sit stop the walk.
================
*/
export function movementModeTransition(
	segment: MovementSegment,
	mode: number,
	speed: number,
	now: number
): { pose: Pose; segment: MovementSegment | null; } {
	const pose = sampleMovement( segment, now );
	if ( isPosture( mode ) ) return { pose, segment: null };
	// A speed of 0 holds the leg where it is (movementDuration).
	return {
		pose,
		segment: {
			from: pose,
			to: segment.to,
			start: now,
			duration: movementDuration( poseDistance( pose, segment.to ), speed )
		}
	};
}

/*
================
movementHeading

8791A0 inverts 8788C0's {sin(yaw), 0, -cos(yaw)}. Keep the coordinate-sector
conversion shared by predicted and received movement.
================
*/
export function movementHeading( from: Pose, to: Pose ): number {
	if ( !sameCoordinateSpace( from.regionId, to.regionId ) ) return from.angle;
	const [dx, dz] = worldDelta( from, to );
	if ( dx === 0 && dz === 0 ) return to.angle;
	// 853550 converts model yaw back to wire bearing by subtracting pi/2.
	const yaw = (Math.atan2( dz, dx ) + Math.PI * 2) % (Math.PI * 2);
	return Math.trunc( yaw / (Math.PI * 2) * HEADING_SCALE );
}
