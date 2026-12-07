/*
===========================================================================

world-camera.ts - the frame's camera: the requested camera in the drawn
scene's space, its follow collision and the optional smoothing

Owns the requested camera, the collision parts of the drawn scene (and the
next one's, prepared alongside its GPU admission so the old scene keeps
its collision until both are ready), the retained collision resolve and
its inputs, and the port-only smooth camera.

===========================================================================
*/
import type { FrameWork, RenderFrameProbe } from "@/engine/contracts/runtime";
import type { WorldCamera, WorldGroup, WorldScene } from "@/engine/contracts/scene";
import { sceneCameraFar } from "@/engine/foundation/rendering/dungeon-camera";
import {
	animatedCameraCandidates,
	cameraCollisionParts,
	clearCameraQueryCache,
	createCameraQueryCache,
	followCameraQuery,
	prepareCameraCollisionParts,
	refitAnimatedCameraParts,
	resolveFollowCamera,
	type RegionCollision
} from "@/engine/foundation/rendering/follow-camera";
import {
	beginCameraSmoothingFrame,
	createCameraSmoothing,
	resetCameraSmoothing,
	smoothCameraDistance,
	smoothCameraHeight
} from "@/engine/foundation/rendering/camera-smoothing";
import { planeKindOf } from "@/engine/foundation/world/plane";
import { regionOffsetXZ } from "@/engine/foundation/world/world-space";
import type { WorldAnimation } from "./world-animation";

// followInput's slots: target xyz, yaw, pitch, distance, height, mounted,
// offset xy, collision distance.
const FOLLOW_INPUT_LENGTH = 11;
const INPUT_TARGET = 0;
const INPUT_YAW = 3;
const INPUT_PITCH = 4;
const INPUT_DISTANCE = 5;
const INPUT_HEIGHT = 6;
const INPUT_MOUNTED = 7;
const INPUT_OFFSET = 8;
const INPUT_COLLISION = 10;
// Collision preparation steps a frame may take, within its optional work.
const COLLISION_STEPS = 40;
// The camera before any is requested.
const DEFAULT_CAMERA: WorldCamera = {
	eye: [ 960, 500, 1400 ],
	target: [ 960, 0, 960 ],
	fov: Math.PI / 3,
	near: 1,
	far: 3500
};

type Parts = ReturnType<typeof cameraCollisionParts>;

/*
================
writeInput

One followInput slot; whether it changed. NaN equals NaN here.
================
*/
function writeInput( out: Float64Array, slot: number, value: number ): boolean {
	const old = out[slot]!;
	out[slot] = value;
	return old !== value && !(old !== old && value !== value);
}

/*
================
followInput

Writes the inputs the follow-camera collision resolve depends on into out
and reports whether they differ from what out held. An absent optional is
NaN; NaN slots compare equal to NaN, so they never force a resolve.
Replaces a JSON key built every frame.
================
*/
function followInput(
	target: readonly [number, number, number],
	follow: NonNullable<WorldCamera["follow"]>,
	distance: number | null,
	out: Float64Array
): boolean {
	let changed = writeInput( out, INPUT_TARGET, target[0] );
	changed = writeInput( out, INPUT_TARGET + 1, target[1] ) || changed;
	changed = writeInput( out, INPUT_TARGET + 2, target[2] ) || changed;
	changed = writeInput( out, INPUT_YAW, follow.yaw ) || changed;
	changed = writeInput( out, INPUT_PITCH, follow.pitch ) || changed;
	changed = writeInput( out, INPUT_DISTANCE, follow.distance ) || changed;
	changed = writeInput( out, INPUT_HEIGHT, follow.height ?? NaN ) || changed;
	changed = writeInput( out, INPUT_MOUNTED, follow.mounted === undefined ? NaN : follow.mounted ? 1 : 0 ) || changed;
	changed = writeInput( out, INPUT_OFFSET, follow.offset?.[0] ?? NaN ) || changed;
	changed = writeInput( out, INPUT_OFFSET + 1, follow.offset?.[1] ?? NaN ) || changed;
	return writeInput( out, INPUT_COLLISION, distance ?? NaN ) || changed;
}

/*
================
CameraFrame

One frame's camera inputs: the drawn scene, its background distance, the
clock, the animation owner (collision candidates' palettes) and the probe.
================
*/
export type CameraFrame = {
	scene: WorldScene | null;
	backgroundDistance: number | undefined;
	seconds: number;
	animation: WorldAnimation;
	probe: RenderFrameProbe | undefined;
};

/*
================
createWorldCamera
================
*/
export function createWorldCamera() {
	let camera: WorldCamera = DEFAULT_CAMERA;
	// The drawn scene's offset from the camera's region, this frame.
	let offsetX = 0, offsetZ = 0;
	// Camera collision parts of a region's terrain survive crossings with it.
	const terrainCollision = new WeakMap<WorldGroup, RegionCollision>();
	const collisionQuery = createCameraQueryCache();
	let collisionScene: WorldScene | null = null, collisionParts: Parts = [], collisionDistance: number | null = null;
	let collisionCamera: WorldCamera | null = null;
	// The /colon byte (+0x3CC), native default on: while clear the clamp
	// takes its no-hit arm (resolveFollowCamera).
	let cameraCollision = true;
	// Port-only, not native: the Experimental "Smooth camera" row eases the
	// follow target's height and the collision release (camera-smoothing.ts).
	const smoothing = createCameraSmoothing();
	let smooth = false;
	// The inputs the retained collisionCamera was resolved for (followInput).
	const collisionInput = new Float64Array( FOLLOW_INPUT_LENGTH );
	let collisionInputValid = false;
	let preparation: ReturnType<typeof prepareCameraCollisionParts> | null = null, prepared: Parts | null = null;

	/*
	================
	adoptParts

	scene's collision parts become the drawn ones.
	================
	*/
	function adoptParts( scene: WorldScene, parts: Parts ) {
		collisionScene = scene;
		collisionParts = parts;
		collisionInputValid = false;
		collisionCamera = null;
		if ( !scene.groups.length ) collisionDistance = null;
	}

	/*
	================
	sceneCamera

	The requested camera in the drawn scene's space, with its far plane.
	================
	*/
	function sceneCamera( scene: WorldScene | null, backgroundDistance: number | undefined ): WorldCamera {
		const offset = camera.originRegion && scene ?
			regionOffsetXZ( scene.originRegion, camera.originRegion ) :
			[ 0, 0 ];
		offsetX = offset[0]!;
		offsetZ = offset[1]!;
		const dungeon = !!scene &&
			(scene.dungeonVisibility !== undefined || planeKindOf( scene.originRegion ) === "cave");
		const far = sceneCameraFar( dungeon, backgroundDistance );
		return {
			...camera,
			...(far !== undefined ? { far } : {}),
			eye: [ camera.eye[0] + offsetX, camera.eye[1], camera.eye[2] + offsetZ ] as const,
			target: [ camera.target[0] + offsetX, camera.target[1], camera.target[2] + offsetZ ] as const
		};
	}

	/*
	================
	refitAnimated

	A visible draw can update its palette after the previous camera query:
	the ray's animated candidates are refitted to the current palettes.
	================
	*/
	function refitAnimated( scene: WorldScene, local: WorldCamera, frame: CameraFrame ) {
		if ( collisionScene !== scene ) adoptParts( scene, cameraCollisionParts( scene, terrainCollision ) );
		const ray = followCameraQuery( local, collisionDistance ).ray;
		const candidates = animatedCameraCandidates( collisionParts, ray );
		const required = new Set( candidates.map( part => part.geometry.bones ) );
		const changed = frame.animation.evaluateRequired( frame.seconds, required );
		refitAnimatedCameraParts( candidates );
		if ( changed.size ) collisionInputValid = false;
	}

	/*
	================
	smoothTarget

	The smooth camera's eased target height, or the target as it is.
	================
	*/
	function smoothTarget( local: WorldCamera, seconds: number ): { local: WorldCamera; step: number; } {
		if ( !camera.follow ) resetCameraSmoothing( smoothing );
		if ( !smooth || !camera.follow ) return { local, step: 0 };
		const step = beginCameraSmoothingFrame( smoothing, {
			seconds,
			space: camera.originRegion ?? 0,
			mounted: !!camera.follow.mounted,
			x: local.target[0],
			z: local.target[2]
		} );
		const height = smoothCameraHeight( smoothing, local.target[1], step );
		return { local: { ...local, target: [ local.target[0], height, local.target[2] ] as const }, step };
	}

	/*
	================
	resolveCollision

	The follow camera's collision, resolved again only when its inputs
	moved. The target-height feedback (68F830) reads the last distance; the
	smooth camera feeds it the eased one, so the lift eases with it.
	================
	*/
	function resolveCollision( local: WorldCamera, probe: RenderFrameProbe | undefined ) {
		const changed = followInput( local.target, camera.follow!, collisionDistance, collisionInput );
		if ( !changed && collisionInputValid ) return;
		const lift = smooth && smoothing.distance !== null ? smoothing.distance : collisionDistance;
		const result = resolveFollowCamera( local, collisionParts, lift, collisionQuery, cameraCollision );
		probe?.worldCount?.( "camera-queries", 1 );
		probe?.worldCount?.( "camera-query-reused", collisionQuery.reused ? 1 : 0 );
		probe?.worldCount?.( "camera-static-hits", collisionQuery.staticHits );
		collisionCamera = result.camera;
		collisionDistance = result.collision;
		// The recorded inputs carry the pre-resolve distance: a resolve that
		// moves it resolves once more next frame, as the string key did.
		collisionInputValid = true;
	}

	/*
	================
	easeDistance

	An obstruction pulls in at once; its release eases back out along the
	same view ray.
	================
	*/
	function easeDistance( local: WorldCamera, step: number ): WorldCamera {
		const query = followCameraQuery( local, collisionDistance );
		const resolved = collisionDistance ?? query.distance;
		const eased = smoothCameraDistance( smoothing, resolved, step );
		if ( eased === resolved ) return local;
		const target = collisionCamera!.target, direction = query.direction;
		const eye = [
			target[0] + direction[0]! * eased,
			target[1] + direction[1]! * eased,
			target[2] + direction[2]! * eased
		] as const;
		return { ...local, eye };
	}

	/*
	================
	clearCollision

	No follow: no collision state is kept.
	================
	*/
	function clearCollision() {
		collisionScene = null;
		collisionParts = [];
		clearCameraQueryCache( collisionQuery );
		collisionDistance = null;
		collisionInputValid = false;
		collisionCamera = null;
	}

	return {
		input: () => camera,
		offsetX: () => offsetX,
		offsetZ: () => offsetZ,
		follows: () => !!camera.follow,
		/*
		================
		set

		A new requested camera; true when its dungeon block changed.
		================
		*/
		set( value: WorldCamera ): boolean {
			const blockChanged = value.dungeonBlock !== camera.dungeonBlock;
			camera = {
				...value,
				follow: value.follow ? { ...value.follow } : undefined,
				eye: [ ...value.eye ],
				target: [ ...value.target ]
			};
			return blockChanged;
		},
		/*
		================
		prepare

		Steps the next scene's collision preparation within the frame's
		optional work.
		================
		*/
		prepare( pending: WorldScene, frameWork: FrameWork | undefined ) {
			if ( !camera.follow || prepared ) return;
			preparation ??= prepareCameraCollisionParts( pending, terrainCollision );
			for ( let work = 0; work < COLLISION_STEPS && (!frameWork || frameWork.remaining() > 0); work++ ) {
				const started = frameWork ? performance.now() : 0;
				const result = preparation.next();
				frameWork?.spend( performance.now() - started );
				if ( !result.done ) continue;
				prepared = result.value;
				preparation = null;
				return;
			}
		},
		ready: () => !camera.follow || !!prepared,
		preparing: () => !!preparation,
		/*
		================
		commit

		The next scene is drawn: its prepared collision with it.
		================
		*/
		commit( scene: WorldScene ) {
			if ( prepared ) adoptParts( scene, prepared );
		},
		/*
		================
		forgetPrepared

		The pending scene changed: its preparation starts over.
		================
		*/
		forgetPrepared() {
			preparation = null;
			prepared = null;
		},
		/*
		================
		frame

		The frame's camera: in the drawn scene's space, collided and eased.
		================
		*/
		frame( frame: CameraFrame ): WorldCamera {
			let local = sceneCamera( frame.scene, frame.backgroundDistance );
			if ( camera.follow && frame.scene ) refitAnimated( frame.scene, local, frame );
			const eased = smoothTarget( local, frame.seconds );
			local = eased.local;
			if ( !camera.follow ) {
				clearCollision();
				return local;
			}
			resolveCollision( local, frame.probe );
			local = { ...local, eye: collisionCamera!.eye, target: collisionCamera!.target };
			return smooth ? easeDistance( local, eased.step ) : local;
		},
		/*
		================
		smooth

		The Experimental "Smooth camera" row. Turning it either way drops the
		history, so the first frame after is the native camera.
		================
		*/
		smooth( enabled: boolean ) {
			if ( (enabled === true) === smooth ) return;
			smooth = enabled === true;
			resetCameraSmoothing( smoothing );
			collisionInputValid = false;
		},
		/*
		================
		collision

		The GM /colon byte (+0x3CC): while clear, 68FAD0 takes its no-hit arm
		and the camera keeps the requested distance; the follow (68F830) runs
		either way. Either flip re-resolves.
		================
		*/
		collision( enabled: boolean ) {
			if ( enabled === cameraCollision ) return;
			cameraCollision = enabled;
			collisionInputValid = false;
		},
		dispose: clearCollision
	};
}

export type WorldCameraOwner = ReturnType<typeof createWorldCamera>;
