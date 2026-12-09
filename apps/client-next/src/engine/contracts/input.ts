/*
===========================================================================

input.ts - the input contract between the display thread and the worker

The display thread accepts every raw input. Pointer drags and the wheel
drive only the camera, which the display thread owns and answers at once
(runtime/input/input.ts). Keys and focus release are what the simulation
worker needs (its held-key set), so only those cross to it, as sequenced
batches the worker acknowledges.

===========================================================================
*/

/** Native wheel units (120 per detent), positive away from the character. */
export type CameraWheelDelta = number & { readonly cameraWheelDelta: unique symbol; };

export type RawInput = {
	kind: "pointer";
	x: number;
	y: number;
	buttons: number;
	timeMs: number;
} | {
	kind: "key";
	code: string;
	down: boolean;
	timeMs: number;
} | {
	kind: "wheel";
	delta: CameraWheelDelta;
	timeMs: number;
} | {
	kind: "release";
	timeMs: number;
};

// The raw inputs the worker receives.
export type WorkerInput = Extract<RawInput, { kind: "key" | "release"; }>;

export type InputCommand = WorkerInput & {
	sequence: number;
};

export interface InputBatch {
	first: number;
	last: number;
	commands: readonly InputCommand[];
}

export interface InputOwner {
	dropNameBinding( value: number ): void;
	dropNamesHeld(): boolean;
	blindBinding( value: number ): void;
	blindHeld(): boolean;
	altHeld(): boolean;
	// True while the mouse mode's camera-drag button is held over the world:
	// an orbit is in progress (67CCA0).
	orbiting(): boolean;
	mouseMode( value: 0 | 1 ): void;
	zoomRail( value: boolean ): void;
	sight( value: import("@/engine/foundation/rendering/camera-options").SightMode ): void;
	camera( playerYaw?: number ): CameraInput;
	// Port-only, custom (the developer replay, #6049): puts the orbit camera
	// where a recording had it (pitch inside the drag's limit). A replay's
	// player holds its camera with it; nothing in the game calls it.
	placeCamera( view: CameraInput ): void;
	// Port-only, custom (#6049): observer hears each camera change the input
	// makes (a drag, the wheel), as it is made; null stops it. The replay
	// recorder samples the camera with it while it records.
	observeCamera( observer: (( view: CameraInput ) => void) | null ): void;
	accept( event: RawInput ): void;
	drain(): InputBatch | null;
	error(): string | null;
}

export interface SimulationInput {
	receive( batch: InputBatch ): void;
	commit(): number;
	lastAccepted(): number;
}

export interface CameraInput {
	readonly yaw: number;
	readonly pitch: number;
	readonly distance: number;
}

/*
================
WorldClickInput

A left press on the world: double is the browser's dblclick, shift, alt
and ctrl the modifiers held (698924 keeps Shift, 693E50 reads Alt and Ctrl).
================
*/
export interface WorldClickInput {
	readonly double?: boolean;
	readonly shift?: boolean;
	readonly alt?: boolean;
	readonly ctrl?: boolean;
}
