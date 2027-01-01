import { planeKindOf } from "@/engine/foundation/world/plane";
import type { Harbour } from "@/engine/foundation/gameplay/harbour";
import { dartCamera } from "@/engine/foundation/gameplay/dart-geometry";
/*
===========================================================================

world-camera.ts - the world camera's presentation

Camera presentation is independent of asset transaction success. Each step
the camera comes from one of three arms: the interface track's playback
(waypoint-player.ts), the free-fly arm while its byte stands (free-fly.ts),
or the follow camera behind the pose, its drawn distance gliding to the
native wheel distance (camera-zoom-ease.ts) and offset by the scripted
camera shakes (camera/camera.ts). The last applied camera is held: the
free arm seeds from it and re-applies it until it moves.

===========================================================================
*/
import { innLocal, roomAt } from "@/engine/foundation/gameplay/tavern-walk";
import type { Renderer } from "@/engine/contracts/runtime";
import type { Pose, SpectatorFocus } from "@/engine/contracts/gameplay";
import type { CameraInput } from "@/engine/contracts/input";
import type { FollowCameraTarget, WorldCamera } from "@/engine/contracts/scene";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { CameraScript } from "@/engine/contracts/camera-script";
import type { CameraWaypoint } from "@/engine/foundation/ui/camera-waypoints";
import type { FreeCameraKeys } from "@/engine/foundation/rendering/free-camera";
import { createZoomEase } from "@/engine/foundation/rendering/camera-zoom-ease";
import {
	cameraFieldOfViewRadians,
	initialCameraFieldOfView,
	initialCameraPitch,
	initialCameraYaw
} from "@/engine/foundation/rendering/camera-options";
import { createCameraScripts } from "./camera/camera";
import { createFreeFly, type FreeFlyView } from "./free-fly";
import { type CameraWaypointSample, createWaypointPlayer } from "./waypoint-player";

// The follow camera's distance before the input names one.
const DEFAULT_FOLLOW_DISTANCE = 80;
// The follow camera's eye height above the pose before the pitch lifts it.
const FOLLOW_EYE_HEIGHT = 20;
const hallColumns = [
	[ -24, -4 ],
	[ -24, -24 ],
	[ 9, -4 ],
	[ 9, -24 ],
	[ 6, -3 ],
	[ 22, -3 ],
	[ -55, -10 ],
	[ -55, -23 ],
	[ 55, -10 ],
	[ 55, -23 ]
] as const;

// Intersect the horizontal camera arm with the timber posts. Feather the
// outer edge so orbiting past a column doesn't snap between zoom levels.
function clearColumns( pose: Pose, yaw: number, pitch: number, zoom: number ) {
	const { x, z } = innLocal( pose );
	const u = Math.cos( yaw - Math.PI / 4 ), v = -Math.sin( yaw - Math.PI / 4 );
	const horizontal = Math.max( .01, Math.cos( pitch ) );
	let distance = zoom;
	for ( const [cx, cz] of hallColumns ) {
		const along = (cx - x) * u + (cz - z) * v;
		const across = Math.abs( (cx - x) * v - (cz - z) * u );
		if ( along <= 0 || across >= 2.4 ) continue;
		const near = Math.max( 13, (along - 1.65) * 5 / horizontal );
		distance = Math.min( distance, near + Math.max( 0, across - 1.4 ) * (zoom - near) );
	}
	return distance;
}
// Ship and inn meshes are outside the terrain collision tree. Clip the
// camera arm in their local coordinates before asking for terrain collision.
export function cabinDistance(
	deck: NonNullable<FollowCameraTarget["boatDeck"]>,
	yaw: number,
	pitch: number,
	zoom: number
) {
	const angle = yaw - deck.yaw, horizontal = Math.cos( pitch );
	const dx = Math.sin( angle ) * horizontal, dz = Math.cos( angle ) * horizontal;
	// Pavilion centred at -167. Allow room for the posts and camera near plane.
	let near = 0, far = zoom;
	for (
		const [offset, delta, radius] of [
			[ -deck.x, dx, 27 ],
			[ -167 - deck.z, dz, 19 ]
		] as const
	) {
		if ( Math.abs( delta ) < 1e-6 ) {
			if ( Math.abs( offset ) >= radius ) return zoom;
			continue;
		}
		const a = (offset - radius) / delta, b = (offset + radius) / delta;
		near = Math.max( near, Math.min( a, b ) );
		far = Math.min( far, Math.max( a, b ) );
	}
	if ( near >= far || near * Math.sin( pitch ) > 27 ) return zoom;
	return Math.min( zoom, Math.max( 5, near ) );
}

export function hallDistance( pose: Pose, yaw: number, pitch: number, zoom: number ) {
	const { x, z } = innLocal( pose );
	const u = Math.cos( yaw - Math.PI / 4 ), v = -Math.sin( yaw - Math.PI / 4 );
	const horizontal = Math.max( .01, Math.cos( pitch ) );
	// Keep the eye on this side of the rear wall, including the upper landing.
	let limit = v < 0 ? (z + 50) * 5 / (-v * horizontal) : Infinity;
	if ( Math.abs( u ) > .001 ) limit = Math.min( limit, (53 - Math.sign( u ) * x) * 5 / (Math.abs( u ) * horizontal) );
	if ( pose.y < 262.5 && z > -33 ) {
		// Stay under the balcony beams and in front of the stair enclosure.
		limit = Math.min( limit, 32 / Math.sin( pitch ) );
		if ( v < 0 && x > -15 ) limit = Math.min( limit, (z + 31) * 5 / (-v * horizontal) );
	}
	return Math.min( zoom, Math.max( 13, limit ) );
}

// Every world camera's clip planes.
const CAMERA_NEAR = 1;
const CAMERA_FAR = 3500;
// The engine's basis: identity looks along -Z with +Y up (the follow
// camera at yaw 0 sits at +Z behind its target).
const FORWARD: readonly [number, number, number] = [ 0, 0, -1 ];
const UP: readonly [number, number, number] = [ 0, 1, 0 ];

/*
================
rotateWaypointVector

A sampled orientation applied to a basis vector (v + 2 * q x (q x v +
w * v) for the quaternion's vector part q): the aim the keyframe's
quaternion describes.
================
*/
function rotateWaypointVector(
	orientation: { readonly x: number; readonly y: number; readonly z: number; readonly w: number; },
	vector: readonly [number, number, number]
): [number, number, number] {
	const qx = orientation.x, qy = orientation.y, qz = orientation.z, qw = orientation.w;
	const vx = vector[0], vy = vector[1], vz = vector[2];
	// Inner cross q x v, then the full turn v + 2 * q x (inner + w * v).
	const ix = qy * vz - qz * vy, iy = qz * vx - qx * vz, iz = qx * vy - qy * vx;
	const tx = ix + qw * vx, ty = iy + qw * vy, tz = iz + qw * vz;
	return [
		vx + 2 * (qy * tz - qz * ty),
		vy + 2 * (qz * tx - qx * tz),
		vz + 2 * (qx * ty - qy * tx)
	];
}

/*
================
CameraStep

One step's inputs: the pose (null off the world), the camera input, the
follow target (null freezes the follow), the dungeon block, the time and
the scripted camera events.
================
*/
export type CameraStep = {
	pose: Pose | null;
	camera?: CameraInput;
	target?: FollowCameraTarget | null;
	block?: number;
	nowMs: number;
	events: readonly CameraScript[];
};

/*
================
createWorldCamera
================
*/
export function createWorldCamera( renderer: Renderer, random: PresentationRandom, harbour?: Harbour ) {
	const scripts = createCameraScripts( random );
	const zoomEase = createZoomEase();
	const freeFly = createFreeFly();
	const waypoints = createWaypointPlayer();
	// Native UI construction resets App+0x38C (818790 via vtable+0x24).
	// Asset resets reuse this runtime's UI and keep its committed projection.
	let fieldOfView = initialCameraFieldOfView();
	let dungeonBlock: number | undefined;
	let lastCamera: WorldCamera | null = null;
	// Port-only, custom: a ranked duel's spectator flies the free arm and
	// looks with the drag (setSpectator).
	let spectator = false;

	/*
	================
	apply

	camera is applied and held.
	================
	*/
	function apply( camera: WorldCamera ) {
		lastCamera = camera;
		renderer.setWorldCamera( camera );
	}

	/*
	================
	waypointCamera

	The sampled track pose as a camera: the final pose stays applied
	(lastCamera holds it for the free-camera hold, as the 6900F8 tail
	copies the camera back to +0x42C).
	================
	*/
	function waypointCamera( pose: Pose, sample: CameraWaypointSample ): WorldCamera {
		const forward = rotateWaypointVector( sample.orientation, FORWARD ), at = sample.position;
		return {
			dungeonBlock,
			originRegion: pose.regionId,
			eye: [ at.x, at.y, at.z ],
			target: [ at.x + forward[0], at.y + forward[1], at.z + forward[2] ],
			up: rotateWaypointVector( sample.orientation, UP ),
			fov: fieldOfView,
			near: CAMERA_NEAR,
			far: CAMERA_FAR
		};
	}

	/*
	================
	followCamera

	The follow camera orbiting pose at the input's yaw, pitch and distance.
	================
	*/
	function followCamera(
		pose: Pose,
		camera: CameraInput | undefined,
		target: FollowCameraTarget | undefined,
		offset: readonly [number, number]
	): WorldCamera {
		const inside = pose.y >= 123 ? roomAt( pose ) : 0;
		const helm = target?.boatView === "helm";
		const yaw = camera?.yaw ?? initialCameraYaw(),
			pitch = Math.max(
				inside ? .16 : helm ? .41 : target?.boatView ? .22 : -Infinity,
				camera?.pitch ?? initialCameraPitch()
			);
		const zoom = camera?.distance ?? DEFAULT_FOLLOW_DISTANCE;
		let distance = inside ? Math.max( 22, Math.min( 350, zoom ) ) : helm ? 305 + zoom * 2.45 : zoom;
		if ( target?.boatDeck && !helm ) distance = cabinDistance( target.boatDeck, yaw, pitch, distance );
		if ( inside ) distance = hallDistance( pose, yaw, pitch, distance );
		if ( inside === 1 ) distance = clearColumns( pose, yaw, pitch, distance );
		// Slip beneath the veranda sign and eaves as the player approaches.
		if ( !inside && pose.y >= 220 && pose.y <= 231 && planeKindOf( pose.regionId ) === "outdoor" ) {
			const { x, z } = innLocal( pose );
			if ( x <= -55 && x >= -85 && Math.abs( z + 17 ) <= 7 ) {
				// Don't back through the solid west facade when leaving the hall.
				const inward = Math.cos( yaw - Math.PI / 4 ) * Math.cos( pitch );
				if ( inward > 0 ) distance = Math.min( distance, Math.max( 13, (-57 - x) * 5 / inward ) );
			}
			if ( Math.abs( x ) < 57 && z >= -3 && z < 40 ) {
				const cap = 14 / Math.max( .15, Math.sin( pitch ) );
				distance = Math.min( distance, cap + Math.max( 0, z - 27 ) ** 2 );
			}
		}
		return {
			dungeonBlock,
			originRegion: pose.regionId,
			follow: { yaw, pitch, distance, height: target?.height, mounted: target?.mounted, offset },
			eye: [
				pose.x + Math.sin( yaw ) * Math.cos( pitch ) * distance,
				pose.y + FOLLOW_EYE_HEIGHT + Math.sin( pitch ) * distance,
				pose.z + Math.cos( yaw ) * Math.cos( pitch ) * distance
			],
			target: [ pose.x, pose.y, pose.z ],
			fov: fieldOfView,
			near: CAMERA_NEAR,
			far: CAMERA_FAR
		};
	}

	/*
	================
	freeCamera

	The moved rig's camera, without the follow: native skips the clamp
	while the byte stands.
	================
	*/
	function freeCamera( pose: Pose, seed: WorldCamera, view: FreeFlyView ): WorldCamera {
		return {
			dungeonBlock,
			originRegion: seed.originRegion ?? pose.regionId,
			eye: view.eye,
			target: view.target,
			up: view.up,
			fov: fieldOfView,
			near: CAMERA_NEAR,
			far: CAMERA_FAR
		};
	}

	/*
	================
	stepFreeFly

	68FAD0 and 68F830 apply nothing while +0x3CE stands, so the player can
	walk away from the camera; the free-fly arm (690146) moves it instead.
	Until a key first moves the rig the last applied camera is re-applied
	as it was, follow and all, so the renderer keeps resolving it the way
	it drew it. A camera the clamp had pulled in therefore springs to the
	eye the follow requested on that first move, since the port's clamp
	lives in the renderer; native baked the clamped distance into +0x37C
	before the byte stood. The byte can stand before any camera was
	applied (the first frame): the live follow becomes the held camera.
	================
	*/
	function stepFreeFly( pose: Pose, live: WorldCamera, nowMs: number ) {
		const seed = lastCamera ??= live;
		const view = freeFly.step( seed, nowMs );
		if ( !view ) {
			renderer.setWorldCamera( seed );
			return;
		}
		apply( freeCamera( pose, seed, view ) );
	}

	/*
	================
	drawnInput

	The camera input with its drawn distance, which glides to the native
	wheel distance. The ease steps with every input, drawn or not.
	================
	*/
	function drawnInput( input: CameraStep ): CameraInput | undefined {
		if ( !input.camera ) return input.camera;
		return { ...input.camera, distance: zoomEase.step( input.camera.distance, input.nowMs ) };
	}

	/*
	================
	follow

	The follow camera behind the followed pose (the target's, else the
	player's), or the free-fly arm while its byte stands.
	================
	*/
	function follow(
		pose: Pose,
		input: CameraStep,
		camera: CameraInput | undefined,
		offset: readonly [number, number]
	) {
		const { match: darts, focused } = harbour?.scene ?? {};
		if ( harbour?.scene?.performanceStart ) {
			apply( harbour.scene.kaliCamera( pose.regionId ) );
			return;
		}
		if ( darts && focused ) {
			apply( dartCamera( darts, pose.regionId ) );
			return;
		}
		const target = input.target ?? undefined, followed = target?.pose ?? pose;
		const live = followCamera( followed, camera, target, offset );
		if ( spectator ) freeFly.setLook( camera ? { yaw: camera.yaw, pitch: camera.pitch } : null );
		if ( freeFly.active() ) stepFreeFly( followed, live, input.nowMs );
		else apply( live );
	}

	/*
	================
	playWaypoints

	While the play byte stands the player drives the camera and the follow
	stays frozen (68F830 returns at once); the end clear inside it hands
	the next step back to the follow. Playback writes the app camera itself
	(6900F8 copies it back to +0x42C), so the free arm resumes from the
	played pose. Returns whether it drove the camera.
	================
	*/
	function playWaypoints( pose: Pose, nowMs: number ): boolean {
		const sample = waypoints.step( nowMs );
		if ( !sample ) return false;
		apply( waypointCamera( pose, sample ) );
		freeFly.forget();
		return true;
	}

	/*
	================
	step

	This step's camera: the track while it plays, else the follow unless
	the target freezes it.
	================
	*/
	function step( input: CameraStep ) {
		dungeonBlock = input.block;
		const offset = scripts.step( input.nowMs, input.events ), camera = drawnInput( input );
		const pose = input.pose;
		if ( !pose ) return;
		if ( playWaypoints( pose, input.nowMs ) ) return;
		if ( input.target !== null ) follow( pose, input, camera, offset );
	}

	return {
		step,
		/*
		================
		setFieldOfView

		The GM console supplies the native command's bounded degree value.
		The world camera owns its projection; no setting is sent to the
		server.
		================
		*/
		setFieldOfView( degrees: number ) {
			fieldOfView = cameraFieldOfViewRadians( degrees );
		},
		setFree: ( free: boolean ) => freeFly.setFree( free ),
		/*
		================
		setSpectator

		Port-only, custom (server SRO_PVP_QUEUE): a ranked duel's spectator
		flies the free arm from where the follow stands now (not the camera
		held from before the trip there) and looks with the drag; leaving
		lands the camera back on the follow.
		================
		*/
		setSpectator( on: boolean ) {
			spectator = on;
			lastCamera = null;
			freeFly.setLook( null );
			freeFly.setFree( on );
		},
		/*
		================
		spectatorFocus

		Port-only, custom (server SRO_PVP_QUEUE): where a spectator's eye
		stands, in a pose's region terms, so the name boards' and damage
		numbers' range measure from it rather than from the hidden body at
		the spot's centre; null unless a spectator's camera is held.
		================
		*/
		spectatorFocus(): SpectatorFocus | null {
			if ( !spectator || !lastCamera || lastCamera.originRegion === undefined ) return null;
			const [x, y, z] = lastCamera.eye;
			return { regionId: lastCamera.originRegion, x, y, z };
		},
		setFreeSpeed: ( speed: number ) => freeFly.setSpeed( speed ),
		setFreeKeys: ( keys: FreeCameraKeys | null ) => freeFly.setKeys( keys ),
		setWaypoints: ( keyframes: readonly CameraWaypoint[] ) => waypoints.setKeyframes( keyframes ),
		setPlaying: ( playing: boolean ) => waypoints.setPlaying( playing ),
		/*
		================
		setCollision

		690C40 ids 118/119 (/colon, /coloff) write the interface byte +0x3CC.
		Only the clamp consults it (68FAD0): set, the eye-to-target segment
		is cast and a hit pulls the camera in; clear, the clamp takes its
		no-hit arm. The follow (68F830) never reads the byte, so this only
		forwards to the renderer, which owns the clamp.
		================
		*/
		setCollision( collision: boolean ) {
			renderer.setWorldCameraCollision( collision );
		},
		/*
		================
		pumpScripts

		A0F567 pumps state timers before the process update (+2C), hence
		before action callbacks can consume projectile/particle random draws.
		================
		*/
		pumpScripts( nowMs: number ) {
			scripts.step( nowMs, [] );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			scripts.reset();
			zoomEase.reset();
		},
		dispose: () => scripts.dispose()
	};
}

export type WorldCameraPresentation = ReturnType<typeof createWorldCamera>;
