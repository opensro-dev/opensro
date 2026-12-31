/*
===========================================================================

world-environment.ts - native environment interpolation and GPU packing

Preserve the native palette and fog fields. Append the optional, port-only
sun direction without changing their offsets or values.

===========================================================================
*/
import { cameraBasis } from "@/engine/foundation/rendering/world-math";
import type { EnvironmentTrack, WorldEnvironment, WorldCamera } from "@/engine/contracts/scene";

// Port-only, not native: Sun direction stage: the sun height (sine of its arc angle) below which
// the light blends toward the zenith so the night flip stays continuous.
const SUN_TWILIGHT_HEIGHT = 0.2;
// CRTDunBlock_Constructor (0x00AD62D0 at 0x00AD64F4): default room ambient
// D3DCOLOR *(pRoom + 0x6c) = 0xFF1E1E1E before CRTDunBlock_ReadFromArchive
// (0x00AD8090 at 0x00AD8181) overwrites it from the .dof block record.
export const DEFAULT_DUNGEON_AMBIENT_COLOR = 0xff1e1e1e;

// Retail EnvironmentVectorTrack_SampleAtTime/EnvironmentScalarTrack_SampleAtTime: clamped endpoints, linear interpolation,
// and a lower-key step for spans below the native epsilon.
/*
================
sampleEnvironment
================
*/
export function sampleEnvironment(
	track: readonly EnvironmentTrack[] | undefined,
	time: number,
	key: "r" | "g" | "b" | "value",
	fallback: number
): number {
	if ( !track?.length ) return fallback;
	let lower = track[0]!, upper = lower;
	for ( const entry of track ) {
		upper = entry;
		if ( time <= entry.t ) break;
		lower = entry;
	}
	const span = upper.t - lower.t,
		fraction = span > 9.999999747378752e-5 ? Math.max( 0, Math.min( 1, (time - lower.t) / span ) ) : 0;
	return (lower[key] ?? fallback) + ((upper[key] ?? fallback) - (lower[key] ?? fallback)) * fraction;
}

// SWorld 8A7D10 event option 25 palette (8A8150 onward), before smoothing.
/*
================
eventColor
================
*/
function eventColor( id: string ): readonly number[] | undefined {
	switch ( id ) {
		case "zenith":
			return [ 46, 75, 156 ];
		case "horizon":
			return [ 105, 76, 138 ];
		case "scatter":
			return [ 104, 66, 115 ];
		case "color0x88":
			return [ 255, 255, 255 ];
		case "color0xf0":
			return [ 128, 49, 62 ];
		case "color0x124":
			return [ 117, 101, 120 ];
		case "color0x18c":
			return [ 134, 139, 86 ];
		case "color0x1c0":
			return [ 1, 1, 1 ];
		case "color0x228":
			return [ 88, 151, 192 ];
		case "color0x2b4":
			return [ 11, 9, 12 ];
		default:
			return undefined;
	}
}
// The first 30 entries are vectors (including fog); the last six are
// already transformed native scalar channels. Never smooth packed GPU colors.
/*
================
environmentTarget
================
*/
export function environmentTarget(
	environment: WorldEnvironment | undefined,
	time: number,
	weather?: import("@/engine/foundation/gameplay/weather").WeatherOptions | null,
	sceneryDistance = 3500
): Float32Array {
	const tracks = environment?.tracks,
		fogRange = Math.min( 2500, Math.fround( Math.fround( sceneryDistance ) * Math.fround( .8 ) ) );
	const target = new Float32Array( 36 );
	// Write the three channels straight to their uniform slots. Each
	// target used to produce ten arrays, a merged array and a copy.
	const color = ( index: number, id: string, fallback: number ) => {
		const override = weather?.eventRain ? eventColor( id ) : undefined;
		const track = tracks?.[id];
		target[index] = override ? override[0]! / 255 : sampleEnvironment( track, time, "r", fallback );
		target[index + 1] = override ? override[1]! / 255 : sampleEnvironment( track, time, "g", fallback );
		target[index + 2] = override ? override[2]! / 255 : sampleEnvironment( track, time, "b", fallback );
	};
	const scalar = ( id: string, fallback: number ) => sampleEnvironment( tracks?.[id], time, "value", fallback );
	color( 0, "color0x88", 1 );
	color( 3, "zenith", .35 );
	color( 6, "color0xf0", 1 );
	color( 9, "color0x124", 1 );
	color( 12, "scatter", 1 );
	color( 15, "color0x18c", 0 );
	color( 18, "horizon", .7 );
	color( 21, "color0x1c0", 0 );
	color( 24, "color0x228", 1 );
	color( 27, "color0x2b4", .7 );
	target[30] = (scalar( "scalar0x25c", -1 ) + 1) * .5;
	target[31] = 1 - Math.max( -1, Math.min( 1, scalar( "scalar0x288", -1 ) ) );
	target[32] = scalar( "scalar0x2e8", 0 ) * fogRange;
	target[33] = scalar( "scalar0x314", 1 ) * fogRange;
	target[34] = (scalar( "cloudAlpha", -1 ) + 1) * .5;
	target[35] = scalar( "starAlpha", 0 );
	if ( weather?.eventRain ) target.set( [ .695, 1, Math.fround( -.2 ) * fogRange, fogRange, 1, -1 ], 30 );
	else if ( weather && weather.mode !== 1 ) {
		// 882BE0 averages all three channels; 882C10 adds -0.2 and clamps.
		for ( const offset of [ 3, 27 ] ) {
			const gray = Math.fround( (target[offset]! + target[offset + 1]! + target[offset + 2]!) / 3 );
			target.fill( gray, offset, offset + 3 );
		}
		target.set( target.subarray( 3, 6 ), 12 );
		target.set( target.subarray( 27, 30 ), 18 );
		for ( const offset of [ 6, 15 ] ) {
			for ( let i = 0; i < 3; i++ ) {
				target[offset + i] = Math.max(
					0,
					Math.min( 1, Math.fround( target[offset + i]! + Math.fround( -.2 ) ) )
				);
			}
		}
		target[30] = 0;
		target[31] = 1;
		target[32] = Math.fround( target[32]! * .5 );
		target[34] = 0;
		target[35] = -1;
	}
	return target;
}
/*
================
advanceEnvironment
================
*/
export function advanceEnvironment(
	previous: Float32Array | null,
	target: Float32Array,
	delta: number,
	immediate = false
): Float32Array {
	if (
		target.length !== 36 || previous && previous.length !== 36 || !Number.isFinite( delta ) || delta < 0 ||
		!target.every( Number.isFinite )
	) throw Error( "Invalid environment transition" );
	if ( !previous || immediate ) return target.slice();
	const factor = Math.min( 1, Math.fround( Math.fround( delta ) * .5 ) ), next = new Float32Array( 36 );
	for ( let i = 0; i < 36; i++ ) {
		// Vector path 8A8436..8A89D8 stores difference and product separately.
		// Scalar path 8A89DC..8A8A7E stores only the final x87 result.
		next[i] = i < 30 ?
			Math.fround( previous[i]! + Math.fround( Math.fround( target[i]! - previous[i]! ) * factor ) ) :
			Math.fround( previous[i]! + (target[i]! - previous[i]!) * factor );
	}
	return next;
}
/*
================
environmentTime
================
*/
export function environmentTime(
	environment: WorldEnvironment | undefined,
	seconds: number,
	clock: { timeOfDay: number; } | null = null
) {
	return clock?.timeOfDay ?? ((environment?.startTimeOfDay ?? .5) + seconds * (environment?.ratePerSecond ?? 0)) % 1;
}
/*
================
worldEnvironment
================
*/
export function worldEnvironment(
	environment: WorldEnvironment | undefined,
	camera: WorldCamera,
	aspect: number,
	seconds: number,
	clock: { timeOfDay: number; lunarDay: number; } | null = null,
	weather?: import("@/engine/foundation/gameplay/weather").WeatherOptions | null,
	state?: Float32Array,
	dungeonAmbient?: number
): Float32Array {
	const time = environmentTime( environment, seconds, clock ),
		values = state ?? environmentTarget( environment, time, weather );
	const { forward: f, right, up } = cameraBasis( camera );
	const tangent = Math.tan( camera.fov / 2 ), near = values[32]!, far = values[33]!;
	const packed = ( v: number ) => Math.trunc( v * 255 ) / 255;
	const terrainRadius = Math.trunc( (Math.fround( far ) + 1280) / 320 );
	// SWorld_RenderDungeonPass (0x008B17E0 at 0x008B1857..0x008B1919) overrides
	// Light0 via CObjRendererVS_ApplyLight0 (0x00A5A710): Diffuse is zeroed
	// (fldz at 0x008B1857 -> g_vLight0Diffuse 0x00F0FF28) and Ambient unpacks
	// CRTDunBlock_GetAmbientColor (0x00ACFB90, *(pRoom + 0x6c)) as R/G/B / 255.0
	// into g_vLight0Ambient (0x00F0FF38). Room block compound objects set flag 4
	// (CRTDunBlock_LoadResObject 0x00AD6BD7 -> 0x00A8F910), so
	// CObjRendererVS_RenderObjectBatch (0x00A5EE80 at 0x00A5EFC6) skips
	// CObjRendererVS_ApplyObjectLight (0x00A59B50) and shades room geometry with
	// c10 = 0.6 * g_vLight0Ambient and c11 = 0. Per-object Light1 point lights
	// (CRTDunBlock_FindNearestPointLight 0x00AD3C30 / CDungeonObj+0xd8 via
	// RenderLight_ApplyLight1 0x00A5A7F0) belong to the separate object-light
	// channel (NATIVE_CHARACTER_LIGHTING).
	// Twenty-two vec4s. Leave unused lanes zeroed. The device patches
	// viewport and star data in this frame's copy after packing.
	const out = new Float32Array( 88 );
	for ( let i = 0; i < 3; i++ ) {
		const fog = Math.max( 0, Math.min( 1, values[27 + i]! ) );
		const light = values[6 + i]!;
		out[i] = values[3 + i]!;
		out[4 + i] = values[18 + i]!;
		out[8 + i] = dungeonAmbient === undefined ? light * .6 : 0;
		out[12 + i] = dungeonAmbient === undefined ? values[9 + i]! : ((dungeonAmbient >>> (16 - i * 8)) & 255) / 255;
		out[16 + i] = f[i]!;
		out[20 + i] = right[i]! * tangent * aspect;
		out[24 + i] = up[i]! * tangent;
		// 8A4D40 packs the shadow-floor TFACTOR as truncated RGB bytes before ADD.
		out[28 + i] = packed( fog );
		out[36 + i] = values[24 + i]!;
		out[40 + i] = (Math.trunc( values[21 + i]! * 255 ) & 255) / 255;
		out[44 + i] = values[12 + i]!;
		out[52 + i] = values[i]!;
		out[72 + i] = packed( Math.fround( Math.sqrt( fog ) ) );
		out[80 + i] = (Math.min( 255, Math.trunc( light * 255 ) ) & 255) / 255;
	}
	// The lighting direction (Experimental > Video > Sun direction): the same
	// X-Y arc the sky's sun quad rides (skyTime.x). Below the horizon the
	// anti-solar point takes over. This artistic night light does not follow
	// the native moon's separately scaled arc. The flip alone would jump a wall's light from one side to the
	// other at the crossing, so within SUN_TWILIGHT_HEIGHT of the horizon the
	// light blends toward the zenith: both sides of the crossing meet straight
	// up and every surface's diffuse stays continuous. Off (stages.y), the
	// shader keeps the retail 45-degree sun.
	const sunAngle = (time - .25) * Math.PI * 2,
		sunHeight = Math.sin( sunAngle ),
		sunFlip = sunHeight < 0 ? -1 : 1,
		twilight = Math.min( 1, Math.abs( sunHeight ) / SUN_TWILIGHT_HEIGHT ),
		sunX = Math.cos( sunAngle ) * sunFlip * twilight,
		sunY = sunHeight * sunFlip * twilight + (1 - twilight),
		sunLength = Math.hypot( sunX, sunY );
	out[3] = values[31]! * 2;
	out[31] = near;
	out[32] = far;
	out[33] = environment && far > near ? 1 : 0;
	out[34] = Math.floor( Math.max( 0, seconds ) * 10 );
	out[35] = camera.eye[1];
	out[47] = Math.max( 1, values[30]! * 80000 );
	out[48] = time;
	out[49] = seconds % 500 / 500;
	out[50] = values[34]!;
	out[51] = values[35]!;
	out[55] = values[31]! * .5;
	out[56] = clock?.lunarDay ?? 14;
	out.fill( 255, 60, 71 );
	out[76] = Math.floor( camera.eye[0] / 320 );
	out[77] = Math.floor( camera.eye[2] / 320 );
	out[78] = terrainRadius * terrainRadius;
	out[79] = environment ? 1 : 0;
	out[83] = 1;
	out[84] = sunX / sunLength;
	out[85] = sunY / sunLength;
	return out;
}
