/*
===========================================================================

free-fly.ts - the interface's free camera (/camera, #1787)

The interface's free-camera byte (CGInterface +0x3CE): while it stands,
ApplyCameraOrbit (68FAD0) and UpdateCameraOrbitTarget (68F830) return
early and the free-fly arm (690146) flies the camera from the keyboard
(foundation/rendering/free-camera.ts). The rig is seeded from the last
applied camera on the first free step; the fades live on the interface
natively and persist across toggles. The keys are null while a text
field owns the keyboard: the arm then returns before it reads a key or
steps a fade.

Port-only, custom: a ranked duel's spectator looks with the mouse (the
follow camera's drag angles, handed in through look), so the rig takes
that yaw and pitch on each step; the native /camera has no look.

===========================================================================
*/
import {
	createFreeCameraFades,
	FREE_CAMERA_DEFAULT_SPEED,
	freeCameraEye,
	seedFreeCamera,
	stepFreeCamera,
	type FreeCameraKeys,
	type FreeCameraRig,
	type Vec3
} from "@/engine/foundation/rendering/free-camera";

const MS_PER_SECOND = 1000;

/*
================
FreeFlyView

Where the moved rig looks from, at and with which up.
================
*/
export type FreeFlyView = { eye: Vec3; up: Vec3; target: Vec3; };

/*
================
createFreeFly
================
*/
export function createFreeFly() {
	let free = false;
	let rig: FreeCameraRig | null = null;
	const fades = createFreeCameraFades();
	let speed = FREE_CAMERA_DEFAULT_SPEED;
	let keys: FreeCameraKeys | null = null;
	let lastStepMs: number | null = null;
	let look: { readonly yaw: number; readonly pitch: number; } | null = null;

	/*
	================
	forget

	The next free step seeds a new rig from the camera then applied.
	================
	*/
	function forget() {
		rig = null;
		lastStepMs = null;
	}

	/*
	================
	setFree

	690C40 case 0x14 (/camera). Each entry starts from the follow's latest
	camera (68F830 rewrites +0x42C every frame the byte is clear).
	================
	*/
	function setFree( value: boolean ) {
		free = value;
		forget();
	}

	/*
	================
	step

	One free-fly step from seed, the last applied camera: the moved rig's
	view, or null until a key first moves it.
	================
	*/
	function step( seed: { readonly eye: Vec3; readonly target: Vec3; }, nowMs: number ): FreeFlyView | null {
		if ( !rig ) rig = seedFreeCamera( seed );
		const dtSeconds = lastStepMs === null ? 0 : Math.max( 0, (nowMs - lastStepMs) / MS_PER_SECOND );
		lastStepMs = nowMs;
		if ( keys ) stepFreeCamera( rig, fades, keys, speed, dtSeconds );
		if ( look && (look.yaw !== rig.yaw || look.pitch !== rig.pitch) ) {
			rig.yaw = look.yaw;
			rig.pitch = look.pitch;
			rig.moved = true;
		}
		if ( !rig.moved ) return null;
		return { ...freeCameraEye( rig ), target: rig.target };
	}

	return {
		setFree,
		forget,
		step,
		active: () => free,
		/*
		================
		setSpeed

		690C40 case 136 (/cs) writes +0x7B0, clamped 1..500 by the console:
		the free-fly arm's translation speed (6902AD, 69040B).
		================
		*/
		setSpeed( value: number ) {
			speed = value;
		},
		/*
		================
		setKeys

		The keys the arm reads this frame, or null while a text field owns
		the keyboard (690146 returns before reading them).
		================
		*/
		setKeys( value: FreeCameraKeys | null ) {
			keys = value;
		},
		/*
		================
		setLook

		The spectator's look angles this step (see the header), or null.
		================
		*/
		setLook( value: { readonly yaw: number; readonly pitch: number; } | null ) {
			look = value;
		}
	};
}
