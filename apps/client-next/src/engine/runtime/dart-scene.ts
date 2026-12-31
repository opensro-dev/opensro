/*
===========================================================================
dart-scene.ts - Black Gull dartboard frame, camera and flight.
Port-only, custom. The close-up and room share normalized scoring points.
===========================================================================
*/
import type { WorldCamera } from "@/engine/contracts/scene";
import type { CharacterActor } from "@/engine/contracts/character";
import { innPoint } from "@/engine/foundation/gameplay/tavern-walk";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import { radians } from "@/engine/foundation/math/angles";

export type Hit = { x: number; y: number; };
export type Vector = [number, number, number];
export const faceRadius = 18.3, scoringRadius = faceRadius * .7752;
// Ten world units per metre. The room uses a 34 cm scoring bed, a 1.73 m
// bull height and a 15 cm dart. Only a focused player sees the magnification.
const CLOSE_BULL = 25, ROOM_BULL = 17.3, ROOM_RADIUS = 1.7;
const ROOM_SCALE = ROOM_RADIUS / scoringRadius;
const BED_LIFT = ROOM_BULL - CLOSE_BULL;
const BASE_Y = 230, FACE_CLEARANCE = .08;
export const closeView = { scale: 1, lift: 0, dart: 1 };
export const roomView = { scale: ROOM_SCALE, lift: BED_LIFT, dart: .2 };
export const release = .46, impact = .89, recovery = 1.16;
const distance = 63, halfHeight = 27, drop = 6.5;
export interface DartsScene {
	gid: number;
	room: number;
	board: ReturnType<typeof innPoint>;
	image: ImageBitmap;
	marks: Hit[];
	player: number;
	shot?: { hit: Hit; elapsed: number; origin?: Vector; onLand: () => void; };
	last: number;
	close: () => void;
}
export let focused = false;
/*
================
focusBoard
================
*/
export function focusBoard( value: boolean ) {
	focused = value;
}
export let match: DartsScene | undefined;
/*
================
beginDarts
================
*/
export function beginDarts( gid: number, room: number, image: ImageBitmap, close: () => void ) {
	// Keep the oche fixed when opening or leaving the board mid-flight.
	const board = innPoint( room === 1 ? 30 : 32, (room === 1 ? -32 : -2) + FACE_CLEARANCE, BASE_Y + CLOSE_BULL );
	match = { gid, room, board, image, marks: [], player: 0, last: performance.now(), close };
	return match;
}
/*
================
endDarts
================
*/
export function endDarts() {
	match?.image.close();
	match = undefined;
}
/*
================
advanceDarts
================
*/
export function advanceDarts( now: number ) {
	if ( !match ) return;
	const shot = match.shot;
	const dt = Math.max( 0, Math.min( .065, (now - match.last) / 1000 ) );
	match.last = now;
	if ( !shot ) return;
	const before = shot.elapsed;
	shot.elapsed += dt;
	if ( before < impact && shot.elapsed >= impact ) shot.onLand();
	if ( shot.elapsed >= recovery ) match.shot = undefined;
}
/*
================
inWorld

Board-local X is screen right, Y is up, and depth increases toward the player.
================
*/
export function inWorld( stage: DartsScene, region: number, x: number, y: number, d: number ): Vector {
	const [a, b] = regionRelativeXZ( region, stage.board );
	return [ a - (x + d) * Math.SQRT1_2, stage.board.y + y, b + (d - x) * Math.SQRT1_2 ];
}
/*
================
dartCamera
================
*/
export function dartCamera( stage: DartsScene, region: number ): WorldCamera {
	return {
		originRegion: region,
		eye: inWorld( stage, region, 0, -drop, distance ),
		target: inWorld( stage, region, 0, -drop, 0 ),
		near: .45,
		far: 2800,
		fov: 2 * Math.atan( halfHeight / distance ),
		lockHorizontalFov: true
	};
}
/*
================
sightBox
================
*/
export function sightBox( width: number, height: number ) {
	const scale = Math.min( width, height ) / (halfHeight * 2);
	return { cx: width / 2, cy: height / 2 - drop * scale, r: scoringRadius * scale };
}
/*
================
atOche
================
*/
export function atOche( actor: CharacterActor, stage: DartsScene ): CharacterActor {
	const [x, y, z] = inWorld( stage, stage.board.regionId, -11, -CLOSE_BULL, 33 );
	return {
		...actor,
		pose: { regionId: stage.board.regionId, x, y, z, yaw: radians( 3 * Math.PI / 4 + .22 ) },
		clip: "gull-throw",
		time: stage.shot?.elapsed ?? 0,
		loop: false,
		layers: undefined,
		clock: undefined,
		animationLod: undefined,
		attachment: undefined,
		boneRotation: undefined
	};
}
/*
================
trajectory
================
*/
export function trajectory( origin: Vector, hit: Hit, t: number, view = closeView ): Vector {
	const u = Math.min( 1, Math.max( 0, t ) );
	const radius = scoringRadius * view.scale;
	return [
		origin[0] * (1 - u) + u * hit.x * radius,
		origin[1] * (1 - u) + u * (view.lift - hit.y * radius) + 10 * u * (1 - u),
		origin[2] * (1 - u) - .2 * view.dart * u
	];
}
