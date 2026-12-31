/*
===========================================================================
dart-geometry.ts - Black Gull dartboard frame, camera and flight.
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
export const faceRadius = 18.3, scoringRadius = 14.186160000000001;
// Ten world units per metre. The room uses a 34 cm scoring bed, a 1.73 m
// bull height and a 15 cm dart. Only a focused player sees the magnification.
export const CLOSE_BULL = 25;
export const closeView = { scale: 1, lift: 0, dart: 1 } as const;
export const roomView = { scale: 0.11983510689291534, lift: -7.7, dart: .2 } as const;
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
export function trajectory(
	origin: Vector,
	hit: Hit,
	t: number,
	view: typeof closeView | typeof roomView = closeView
): Vector {
	const u = Math.min( 1, Math.max( 0, t ) );
	const radius = scoringRadius * view.scale;
	return [
		origin[0] * (1 - u) + u * hit.x * radius,
		origin[1] * (1 - u) + u * (view.lift - hit.y * radius) + 10 * u * (1 - u),
		origin[2] * (1 - u) - .2 * view.dart * u
	];
}
