/*
===========================================================================

body-shape.ts - character height and body volume

Retail 8E7E00 reads the volume tables CCCF08/CCCF68; BC0110 binds their
entries to bone names. Volume is a radial skin deformation of a few bones,
NOT a world X/Z scale or an inherited bone scale. The CPU pose
(animation-pose.ts) and the GPU skeleton pass (gpu-animation-plan.ts) both
read bodyBoneRange, so the two scale each bone by the same float32 bytes.

===========================================================================
*/

// The packed byte that means "no volume set": the middle index.
const UNSET_VOLUME_BYTE = 255;
// The default volume index: no bone is scaled.
const DEFAULT_VOLUME = 2;
// The thinnest and thickest volume indices.
const MIN_VOLUME = 0;
const MAX_VOLUME = 4;
// A packed volume nibble at or past this is invalid and reads as the thinnest.
const INVALID_VOLUME_NIBBLE = 8;
// The volume index sits in the high nibble of the packed byte.
const VOLUME_NIBBLE_SHIFT = 4;
// One volume step is half of the way from the default to an end.
const VOLUME_STEP = .5;
// A height or volume change blends over one second (6D08C0).
const BLEND_SECONDS = 1;

// Each scaled bone's thinnest and thickest radial scale, male then female.
const BONE_RANGES: Readonly<Record<string, readonly [number, number, number, number]>> = {
	"Bip01 Spine": [ .88, 1.1, .95, 1.1 ],
	"Bip01 Spine1": [ .95, 1.11, .95, 1 ],
	"Bip01 L UpperArm": [ .92, 1.2, .95, 1.15 ],
	"Bip01 R UpperArm": [ .92, 1.2, .95, 1.15 ],
	"Bip01 L Thigh": [ .9, 1.15, .9, 1.15 ],
	"Bip01 R Thigh": [ .9, 1.15, .9, 1.15 ],
	"Bip01 Pelvis": [ .9, 1, .9, 1.08 ],
	"Bone01": [ 1, 1, .8, 1.18 ]
} as const;

/*
================
bodyVolumeIndex

The volume index (0 to 4) of a packed appearance byte, or of index when
no byte was sent.
================
*/
export function bodyVolumeIndex( packed: number | undefined, index: number ): number {
	if ( packed === UNSET_VOLUME_BYTE ) return DEFAULT_VOLUME;
	const value = packed === undefined ? index : packed >>> VOLUME_NIBBLE_SHIFT;
	if ( value >= INVALID_VOLUME_NIBBLE ) return MIN_VOLUME;
	return Math.max( MIN_VOLUME, Math.min( MAX_VOLUME, value ) );
}

/*
================
bodyBoneRange

The thinnest and thickest radial scale of a bone (volume 0 and 4), as
float32: the GPU skeleton plan stores the same pair per node. A bone the
tables do not name is never scaled.
================
*/
export function bodyBoneRange( name: string, female: boolean ): [number, number] {
	const range = BONE_RANGES[name];
	if ( !range ) return [ 1, 1 ];
	const at = female ? 2 : 0;
	return [ Math.fround( range[at]! ), Math.fround( range[at + 1]! ) ];
}

/*
================
bodyBoneScale

The radial scale of a bone at volume: from its thinnest scale to 1 over
indices 0 to 2, then from 1 to its thickest over 2 to 4.
================
*/
export function bodyBoneScale( name: string, volume: number, female: boolean ): number {
	const [low, high] = bodyBoneRange( name, female );
	const v = Math.max( MIN_VOLUME, Math.min( MAX_VOLUME, volume ) );
	if ( v <= DEFAULT_VOLUME ) return Math.fround( low + (1 - low) * Math.fround( v * VOLUME_STEP ) );
	return Math.fround( 1 + (high - 1) * Math.fround( (v - DEFAULT_VOLUME) * VOLUME_STEP ) );
}

/*
================
BodyShapeBlend

The displayed height and volume, and the blend toward the target values.
================
*/
export interface BodyShapeBlend {
	readonly key: string;
	readonly height: number;
	readonly volume: number;
	readonly fromHeight: number;
	readonly fromVolume: number;
	readonly targetHeight: number;
	readonly targetVolume: number;
	readonly started: number;
}

/*
================
advanceBodyShape

6D0B40 retargets from the currently displayed values; 6D08C0 advances
linearly over BLEND_SECONDS. A new key (another character) starts at its
target.
================
*/
export function advanceBodyShape(
	previous: BodyShapeBlend | null,
	key: string,
	height: number,
	volume: number,
	seconds: number
): BodyShapeBlend {
	if ( !previous || previous.key !== key ) {
		return {
			key,
			height,
			volume,
			fromHeight: height,
			fromVolume: volume,
			targetHeight: height,
			targetVolume: volume,
			started: seconds
		};
	}
	let state = previous;
	if ( height !== state.targetHeight || volume !== state.targetVolume ) {
		state = {
			...state,
			fromHeight: state.height,
			fromVolume: state.volume,
			targetHeight: height,
			targetVolume: volume,
			started: seconds
		};
	}
	const t = Math.min( BLEND_SECONDS, Math.max( 0, seconds - state.started ) ) / BLEND_SECONDS;
	return {
		...state,
		height: Math.fround( state.fromHeight + (height - state.fromHeight) * t ),
		volume: Math.fround( state.fromVolume + (volume - state.fromVolume) * t )
	};
}
