/*
===========================================================================

ui.ts - device-owned UI textures, instance storage and draw bindings

Stable buffers and bundles survive data edits. Texture replacement advances
resourceRevision so no retained bind group can refer to a retired texture.

===========================================================================
*/
import type { UiAnchors, UiScene, UiQuad, UiUploads } from "@/engine/contracts/ui";
import { SHEET_ALPHA_RANGE } from "@/engine/foundation/ui/decor-layout";
import { ANCHOR_CHARACTER, ANCHOR_DAMAGE, ANCHOR_HIDDEN } from "@/engine/foundation/ui/world-labels";
import { createUiAnchors } from "./ui-anchors";
import type { UiDraw } from "@/engine/runtime/renderer/internal/gpu-contract";
import { uiRecordCount, UI_RECORD_LIMIT } from "@/engine/foundation/rendering/text-run";
import { destroyNow, type Retire } from "./retirement";
import { readPortraitPixels, type PortraitPixels } from "./portrait-readback";
import type { UiTexture } from "@/engine/contracts/texture";
import {
	decodeNativeTextureLevel,
	nativeTextureBlockBytes,
	nativeTextureFeature,
	nativeTextureLevelBytes,
	validateNativeTexture
} from "@/engine/foundation/assets/native-texture";

// The edge of a block-compressed block; WebGPU needs block-aligned extents.
const BLOCK_SIDE = 4;
// Added to a quad's uv turn (0-3) when it samples nearest; ui-quads decodes it.
const NEAREST_FLAG = 4;
// Added to the same slot when the quad's texture repeats (UiQuad.tiled).
const TILED_FLAG = 8;
// The staff nameplate layer (UiQuad.fx, staff-nameplate.ts) rides the same
// slot as its code times this unit; the shader animates it from viewport.w.
const STAFF_FX_UNIT = 16;
const STAFF_FX_CODE: Readonly<Record<NonNullable<UiQuad["fx"]>, number>> = {
	"staff-aura": 1,
	"staff-spark": 2
};
// The same slot's codes for a sheet of pictures (UiQuad.sheet), as it is and
// tinted. Its columns, rows, frames and seconds ride in the right colour.
const SHEET_CODE = 3;
const TINTED_SHEET_CODE = 4;
// The clock the shader reads wraps here, so an f32 keeps its fraction.
const FX_CLOCK_WRAP_SECONDS = 3600;
// Resident UI texture bytes the slots may hold together.
const UI_TEXTURE_BUDGET_BYTES = 64 << 20;
// One instance record: 28 floats (the shader's Quad).
const UI_RECORD_BYTES = 112;
// The instance buffer a session starts with; a crowd grows it (prepare).
const UI_INITIAL_RECORDS = 8192;
// A record's floats, and its depth word (effects.w). An anchored quad
// (UiQuad.anchorSlot) stores its anchor row plus one, negated, there: a
// depth is never negative, and the vertex stage reads the row's instead.
const UI_RECORD_FLOATS = 28;
// Custom upload policy: skip unchanged HUD spans over 8 KiB, at most three splits.
const HUD_GAP_FLOATS = 2048, MAX_RANGE_SPLITS = 3;
const RECORD_DEPTH = 23;
const FLOAT_BYTES = 4;
// Device-owned UI resources. Stable instance storage and draw bundles survive data edits.
/*
================
layerCode

The number the shader knows a quad's animated layer by; 0 for a plain quad.
================
*/
function layerCode( { fx, sheet }: UiQuad ): number {
	if ( sheet ) return sheet.tinted ? TINTED_SHEET_CODE : SHEET_CODE;
	return fx ? STAFF_FX_CODE[fx] : 0;
}

/*
================
rightLane

The record's last four floats: a sheet's measures, or the right colour.
================
*/
function rightLane( { sheet, rightColor, color }: UiQuad ): readonly number[] {
	return sheet ? [ sheet.columns, sheet.rows, sheet.frames, sheet.seconds ] : rightColor ?? color;
}

/*
================
createUiResources

bitmapPixels, when given, converts a bitmap to pixels the upload
writes directly (the readback in foundation/rendering/pick-alpha, on
the adapters adapterRoutesBitmapsViaPixels names); without it, and
when it returns null, bitmaps upload by external-image copy as before.
================
*/
export function createUiResources(
	device: GPUDevice,
	format: GPUTextureFormat,
	// The portrait targets render character draws, so they follow the HDR
	// stage's scene format; the UI quads always render into the presented
	// 8-bit frame.
	sceneFormat: () => GPUTextureFormat,
	retire: Retire = destroyNow,
	bitmapPixels?: ( image: ImageBitmap ) => ImageData | null
) {
	const shader = device.createShaderModule( {
		label: "ui-quads",
		code: `
/*
================
Quad
================
*/
struct Quad {
	rect: vec4f,
	uv: vec4f,
	color: vec4f,
	clip: vec4f,
	maskRect: vec4f,
	effects: vec4f,
	rightColor: vec4f
};
@group(0) @binding(0) var<storage, read> quads: array<Quad>;
@group(0) @binding(1) var<uniform> viewport: vec4f;
@group(0) @binding(2) var tex: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var maskTex: texture_2d<f32>;
// The world anchors placed labels name and the view they are projected
// through (ui-anchors.ts, world-labels.ts).
@group(0) @binding(5) var<storage, read> anchors: array<vec4f>;
@group(0) @binding(6) var<uniform> view: mat4x4f;
const SHEET = ${SHEET_CODE}.0;
const TINTED_SHEET = ${TINTED_SHEET_CODE}.0;
const SHEET_ALPHA_RANGE = ${SHEET_ALPHA_RANGE}.0;
const ANCHOR_HIDDEN = ${ANCHOR_HIDDEN}u;
const ANCHOR_CHARACTER = ${ANCHOR_CHARACTER}u;
const ANCHOR_DAMAGE = ${ANCHOR_DAMAGE}u;

/*
================
Out
================
*/
struct Out {
	@builtin(position) position: vec4f,
	@location(0) uv: vec2f,
	@location(1) color: vec4f,
	@location(2) point: vec2f,
	@location(3) @interpolate(flat) clip: vec4f,
	@location(4) maskUv: vec2f,
	@location(5) @interpolate(flat) cutoff: f32,
	@location(6) @interpolate(flat) uvRect: vec4f,
	@location(7) @interpolate(flat) nearest: f32,
	@location(8) @interpolate(flat) rotated: f32,
	@location(9) @interpolate(flat) rect: vec4f,
	@location(10) @interpolate(flat) tiled: f32,
	@location(11) @interpolate(flat) padded: f32,
	// The staff nameplate layer (0 none, 1 aura, 2 spark) and the
	// device clock in seconds; the fragment stage has no viewport binding.
	@location(12) @interpolate(flat) fx: vec2f,
	// A sheet's columns, rows, frames and seconds.
	@location(13) @interpolate(flat) sheet: vec4f
};

/*
================
sheetPicture

Port-only (contracts/decor.ts): one picture of a sheet at uv, the mean of four
points of the output pixel, which is d of the picture's texels wide. The colour
comes back premultiplied; no point reaches the neighbouring picture.
================
*/
fn sheetPicture( index: f32, sheet: vec4f, uv: vec2f, d: vec2f ) -> vec4f {
	let picture = vec2f( textureDimensions( tex ) ) / sheet.xy;
	// Whole numbers: a device may round 6.0 / 6.0 down, and look past the sheet.
	let number = u32( index );
	let columns = u32( sheet.x );
	let cell = vec2f( vec2u( number % columns, number / columns ) );
	var sum = vec4f( 0 );
	for ( var tap = 0; tap < 4; tap++ ) {
		let corner = vec2f( f32( tap % 2 ), f32( tap / 2 ) ) - 0.5;
		let at = clamp( uv + corner * 0.5 * d / picture, 0.5 / picture, 1 - 0.5 / picture );
		let texel = textureSampleLevel( tex, samp, ( cell + at ) / sheet.xy, 0 );
		sum += vec4f( texel.rgb * texel.a, texel.a );
	}
	return sum / 4;
}

/*
================
sheetColor

Port-only (contracts/decor.ts): the sheet at this time, between two of its
pictures. A tinted one holds shares: of white, of the tint, and of the tint
with its channels turned.
================
*/
fn sheetColor( sheet: vec4f, uv: vec2f, d: vec2f, clock: f32, tint: vec4f, tinted: bool ) -> vec4f {
	let time = fract( clock / sheet.w ) * sheet.z;
	let frame = min( floor( time ), sheet.z - 1 );
	let now = sheetPicture( frame, sheet, uv, d );
	let next = sheetPicture( select( frame + 1, 0, frame + 1 >= sheet.z ), sheet, uv, d );
	let mixed = mix( now, next, fract( time ) );
	let color = mixed.rgb / max( mixed.a, 1e-4 );
	let dyed = min( color.r + tint.rgb * color.g + tint.brg * color.b, vec3f( 1 ) );
	return vec4f( select( color, dyed, tinted ), min( mixed.a * tint.a * SHEET_ALPHA_RANGE, 1 ) );
}

/*
================
staffHue

Port-only (staff-nameplate.ts): a spark's saturated colour on the hue wheel,
h in [0, 1).
================
*/
fn staffHue( h: f32 ) -> vec3f {
	return clamp( abs( fract( h + vec3f( 0, 2.0 / 3.0, 1.0 / 3.0 ) ) * 6 - 3 ) - 1, vec3f( 0 ), vec3f( 1 ) );
}

/*
================
areaSample

Port-only, not native: the exact box average of the texels one output
pixel covers, for the UI size slider's fractional scales. The retail
client draws its bitmap font and window art at whole pixels only, so
nearest sampling at 1.5x makes some texels one pixel wide and others two,
and at 0.75x drops whole strokes. Weighting each texel by the area it
covers keeps every texel the same size and every stroke present. Where the
pixel grid matches the texel grid (100%, and whole-number enlargements)
each pixel covers one texel and this equals nearest sampling exactly.
Footprints wider than AREA_TAPS texels (below half size) are not taken.
================
*/
const AREA_TAPS = 3;
// The display transfer the 8-bit frame is encoded in (sRGB, as a power).
const DISPLAY_GAMMA = 2.2;
// UI units each unrotated quad grows by (vs): one texel's footprint at half size.
const EDGE_PAD = 2.0;
const SCALE_EPSILON = 0.002;
const TEXEL_EPSILON = 0.01;
fn areaSample( t: vec2f, d: vec2f, rect: vec4f, tiled: bool, art: bool ) -> vec4f {
	let size = vec2f( textureDimensions( tex ) );
	// The quad's own texels: an atlas glyph never averages its neighbour.
	// A mirrored quad (the tooltip's right edge, uv 1,1,-1,-1) runs its uv
	// backwards; order the ends, or clamp() collapses to one edge and the
	// quad samples nothing (#1973).
	let start = rect.xy * size;
	let end = ( rect.xy + rect.zw ) * size;
	let lowEdge = min( start, end );
	let highEdge = max( start, end );
	let lo = clamp( t - d * 0.5, lowEdge, highEdge );
	let hi = clamp( t + d * 0.5, lowEdge, highEdge );
	let first = floor( lo );
	var sum = vec4f( 0 );
	var weight = 0.0;
	for ( var y = 0; y < AREA_TAPS; y++ ) {
		for ( var x = 0; x < AREA_TAPS; x++ ) {
			let cell = first + vec2f( f32( x ), f32( y ) );
			let overlap = max( min( hi, cell + 1 ) - max( lo, cell ), vec2f( 0 ) );
			let w = overlap.x * overlap.y;
			if ( w > 0 ) {
				// A tiled quad's cells run past the texture: they wrap, as it repeats.
				let wrapped = cell - floor( cell / size ) * size;
				let texel = textureLoad( tex, vec2i( select( clamp( cell, vec2f( 0 ), size - 1 ), wrapped, tiled ) ), 0 );
				// Premultiplied, so a transparent texel adds no colour.
				sum += vec4f( pow( texel.rgb, vec3f( DISPLAY_GAMMA ) ) * texel.a, texel.a ) * w;
				weight += w;
			}
		}
	}
	if ( weight <= 0 ) {
		return vec4f( 0 );
	}
	// Text: over the pixel's whole footprint, the part outside the quad
	// transparent, so an edge pixel holds only the ink that reaches it.
	// Artwork: over the part the quad covers. Window art abuts other art (a
	// frame's border against its background tile); two partial coverages
	// of one pixel would let the world through as a thin line, where the
	// retail client, drawing at whole pixels, leaves none.
	let alpha = sum.a / select( d.x * d.y, weight, art );
	// Colours average in linear light, so a mixed edge keeps its brightness.
	let rgb = select( vec3f( 0 ), pow( sum.rgb / sum.a, vec3f( 1 / DISPLAY_GAMMA ) ), sum.a > 0 );
	return vec4f( rgb, alpha );
}

/*
================
perceivedCoverage

The frame blends gamma-encoded colours, so a half-covered pixel of light
text on a dark panel would show at a fifth of its brightness and thin
strokes would look weak. Lift the coverage to the value that blends to the
right light: light text over the dark panels it sits on, and the mirror
rule for dark text (shadows, text on light plates). Full and empty
coverage are unchanged.
================
*/
fn perceivedCoverage( coverage: f32, color: vec3f ) -> f32 {
	let light = dot( color, vec3f( 0.2126, 0.7152, 0.0722 ) ) >= 0.5;
	let lifted = pow( coverage, 1 / DISPLAY_GAMMA );
	let mirrored = 1 - pow( 1 - coverage, 1 / DISPLAY_GAMMA );
	return select( mirrored, lifted, light );
}

/*
================
anchorOrigin

world-labels.ts: an anchored quad's screen origin and depth from its row
(x, y, z, mode), with opacity in w; w 0 when the row hides it: a released row, an
anchor behind the eye, a character's outside the view volume or a world
anchor's outside the depth range, as the CPU placement culled them. A
character's origin snaps to its whole pixel (projectCharacterAnchor), so
text stays translation-invariant.
================
*/
fn anchorOrigin( slot: u32 ) -> vec4f {
	let row = anchors[slot];
	let clip = view * vec4f( row.xyz, 1 );
	let mode = u32( row.w );
	if ( mode == ANCHOR_HIDDEN || clip.w <= 0 ) {
		return vec4f( 0 );
	}
	let ndc = clip.xyz / clip.w;
	let character = mode == ANCHOR_CHARACTER;
	let outsideDepth = ndc.z < 0 || ndc.z > 1;
	let outsideView = any( abs( ndc.xy ) > vec2f( 1 ) );
	if ( outsideDepth || ( character && outsideView ) ) {
		return vec4f( 0 );
	}
	let screen = vec2f( ( 1 + ndc.x ) * viewport.x / 2, ( 1 - ndc.y ) * viewport.y / 2 );
	if ( mode >= ANCHOR_DAMAGE ) {
		let motion = anchors[mode - ANCHOR_DAMAGE];
		return vec4f( screen.x, screen.y - motion.x, ndc.z, motion.y );
	}
	return vec4f( select( screen, trunc( screen ), character ), ndc.z, 1 );
}

/*
================
vs
================
*/
@vertex fn vs( @builtin(vertex_index) v: u32, @builtin(instance_index) i: u32 ) -> Out {
	let corners = array<vec2f, 6>(
		vec2f( 0, 0 ), vec2f( 1, 0 ), vec2f( 0, 1 ),
		vec2f( 0, 1 ), vec2f( 1, 0 ), vec2f( 1, 1 )
	);
	let q = quads[i];
	let angle = q.effects.z;
	// effects.w: the quad's depth, or its anchor row plus one, negated.
	var base = q.rect;
	var depth = q.effects.w;
	var opacity = 1.0;
	if ( depth < 0 ) {
		let anchor = anchorOrigin( u32( -depth ) - 1 );
		if ( anchor.w == 0 ) {
			var hidden: Out;
			hidden.position = vec4f( 0, 0, 2, 1 );
			return hidden;
		}
		base = vec4f( q.rect.xy + anchor.xy, q.rect.zw );
		depth = anchor.z;
		opacity = anchor.w;
	}
	// effects.x packs the uv turn (0-3), NEAREST_FLAG (4), TILED_FLAG (8)
	// and an animated layer times STAFF_FX_UNIT (16): the staff nameplate's
	// 1 aura and 2 spark, then a sheet (SHEET, TINTED_SHEET). viewport.w is
	// the device clock in seconds.
	let flags = u32( q.effects.x );
	let fx = flags / 16;
	let isSheet = f32( fx ) >= SHEET;
	let clock = viewport.w;
	// A spark moves its whole quad (rect), so the edge pad and its discard
	// below follow it instead of clipping it.
	var rect = base;
	var sparkLife = 1.0;
	if ( fx == 2 ) {
		// A spark rises 16 units over its life and swells then shrinks,
		// swaying as it goes; its phase comes from where it stands.
		let phase = fract( base.x * 0.137 + base.y * 0.071 );
		let rise = fract( clock * 0.7 + phase );
		sparkLife = sin( rise * 3.14159265 );
		let size = base.zw * ( 0.5 + sparkLife );
		let centre = base.xy + base.zw * 0.5 + vec2f( sin( clock * 3 + phase * 6.2831853 ) * 3, -rise * 16 );
		rect = vec4f( centre - size * 0.5, size );
	}
	// An unrotated quad grows by EDGE_PAD UI units on each side, its uv with
	// it: a fractional scale's edge texels cover pixels whose centres lie
	// outside the rect. fs discards the pad unless it takes the area average.
	// Pad only a quad whose texels miss whole pixels: at 100% and at whole
	// enlargements nothing is padded and the default path shades no extra
	// fragments. viewport.z is pixels per UI unit (0 = unknown: pad).
	// A mirrored quad's uv extent is negative; its texel count is not.
	var texels = abs( q.uv.zw ) * vec2f( textureDimensions( tex ) );
	if ( flags % 2 == 1 ) {
		texels = texels.yx;
	}
	let pixelsPerTexel = viewport.z * rect.zw / max( texels, vec2f( 1e-6 ) );
	let onGrid = viewport.z > 0 &&
		all( abs( pixelsPerTexel - round( pixelsPerTexel ) ) < vec2f( SCALE_EPSILON ) ) &&
		all( pixelsPerTexel > vec2f( 0.5 ) );
	let padded = !isSheet && angle == 0 && all( rect.zw > vec2f( 0 ) ) && !onGrid;
	let pad = select( vec2f( 0 ), vec2f( EDGE_PAD ) / rect.zw, padded );
	let c = corners[v] * ( 1 + 2 * pad ) - pad;
	let local = ( c - 0.5 ) * rect.zw;
	let p = rect.xy + rect.zw * 0.5 + vec2f(
		local.x * cos( angle ) - local.y * sin( angle ),
		local.x * sin( angle ) + local.y * cos( angle )
	);
	var o: Out;
	o.position = vec4f( p.x / viewport.x * 2 - 1, 1 - p.y / viewport.y * 2, depth, 1 );
	var uv = c;
	let turn = flags % 4;
	if ( turn == 1 ) {
		uv = vec2f( c.y, 1 - c.x );
	} else if ( turn == 2 ) {
		uv = 1 - c;
	} else if ( turn == 3 ) {
		uv = vec2f( 1 - c.y, c.x );
	}
	o.uv = q.uv.xy + uv * q.uv.zw;
	o.cutoff = q.effects.y;
	o.color = select( mix( q.color, q.rightColor, clamp( c.x, 0.0, 1.0 ) ), q.color, isSheet );
	o.sheet = select( vec4f( 1 ), q.rightColor, isSheet );
	o.color.a *= opacity;
	if ( fx == 2 ) {
		o.color = vec4f( mix( staffHue( fract( base.x * 0.05 + clock * 0.5 ) ), vec3f( 1 ), 0.4 ), o.color.a * sparkLife );
	}
	o.fx = vec2f( f32( fx ), clock );
	o.point = p;
	o.clip = q.clip;
	o.maskUv = ( p - q.maskRect.xy ) / q.maskRect.zw;
	o.uvRect = q.uv;
	o.nearest = select( 0.0, 1.0, ( flags / 4 ) % 2 == 1 );
	o.tiled = select( 0.0, 1.0, ( flags / 8 ) % 2 == 1 );
	o.padded = select( 0.0, 1.0, padded );
	o.rotated = select( 0.0, 1.0, angle != 0 );
	o.rect = rect;
	return o;
}

/*
================
fs
================
*/
@fragment fn fs( i: Out ) -> @location(0) vec4f {
	// Derivatives first, in uniform control flow.
	let t = i.uv * vec2f( textureDimensions( tex ) );
	let d = fwidth( t );
	// Output pixels per UI unit: 1 at 100%, 2 on a 2x display, 1.5 at 150%.
	let scale = 1 / max( fwidth( i.point ).x, 1e-6 );
	// A tiled quad repeats its texture: sample within one copy (fract), while
	// t and its derivatives above keep the unwrapped, continuous uv.
	let sampled = textureSample( tex, samp, select( i.uv, fract( i.uv ), i.tiled == 1 ) );
	let masked = textureSample( maskTex, samp, i.maskUv ).a;
	if ( any( i.point < i.clip.xy ) || any( i.point >= i.clip.xy + i.clip.zw ) ) {
		discard;
	}
	if ( i.fx.x >= SHEET ) {
		return sheetColor( i.sheet, i.uv, d / i.sheet.xy, i.fx.y, i.color, i.fx.x == TINTED_SHEET );
	}
	// One rule for every path that scales the retail bitmaps (the UI size
	// slider, a fitted window, the region banner, display density), decided
	// per quad by its own texels per output pixel. A nearest quad (all text)
	// at a whole-number magnification keeps nearest sampling and is pixel
	// for pixel unchanged; at any other ratio it takes the area average with
	// perceived coverage. Artwork drawn texel for texel takes the area
	// average at a fractional UI scale; stretched art keeps its linear filter.
	let magnification = 1 / max( d, vec2f( 1e-6 ) );
	let aligned = all( abs( magnification - round( magnification ) ) < vec2f( SCALE_EPSILON ) ) &&
		all( magnification > vec2f( 0.5 ) );
	let whole = abs( scale - round( scale ) ) < SCALE_EPSILON;
	let texelForTexel = all( abs( d * scale - 1 ) < vec2f( TEXEL_EPSILON ) );
	let text = i.nearest == 1 && !aligned;
	let art = i.nearest == 0 && !whole && texelForTexel;
	let area = i.rotated == 0 && all( d <= vec2f( f32( AREA_TAPS - 1 ) ) ) && ( text || art );
	var texel = sampled;
	if ( area ) {
		texel = areaSample( t, d, i.uvRect, i.tiled == 1, art );
		if ( i.nearest == 1 ) {
			texel.a = perceivedCoverage( texel.a, i.color.rgb );
		}
	} else if ( i.padded == 1 && ( any( i.point < i.rect.xy ) || any( i.point >= i.rect.xy + i.rect.zw ) ) ) {
		// The vertex pad, outside the quad: the unpadded quad's pixels only.
		// An unpadded quad already covers exactly its own pixels; testing its
		// interpolated point again dropped the pixel whose centre lay on an
		// edge shared with the next quad (a window on a half pixel), and the
		// world showed through as a line.
		discard;
	}
	let color = texel * i.color;
	if ( color.a < i.cutoff ) {
		discard;
	}
	var shaded = vec4f( color.rgb, color.a * masked );
	if ( i.fx.x > 0 ) {
		// The halo and the sparks are soft round glows, not squares; the
		// halo, a steady gold, breathes.
		let r = length( ( i.uv - 0.5 ) * 2 );
		let inner = select( 0.2, 0.35, i.fx.x == 1 );
		let pulse = select( 1.0, 0.6 + 0.4 * sin( i.fx.y * 3 ), i.fx.x == 1 );
		shaded = vec4f( shaded.rgb, shaded.a * ( 1 - smoothstep( inner, 1.0, r ) ) * pulse );
	}
	return shaded;
}
`
	} );
	const layout = device.createBindGroupLayout( {
		entries: [
			{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
			{ binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
			// The vertex stage reads the texture's size to decide the edge pad.
			{ binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
			{ binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 5, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
			{ binding: 6, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }
		]
	} );
	let pipeline: GPURenderPipeline | null = null,
		worldPipeline: GPURenderPipeline | null = null,
		additivePipeline: GPURenderPipeline | null = null,
		disposed = false;
	/*
	================
	descriptor
	================
	*/
	const descriptor = ( depthCompare: GPUCompareFunction, additive = false ): GPURenderPipelineDescriptor => ({
		label: "gpu-ui",
		layout: device.createPipelineLayout( { bindGroupLayouts: [ layout ] } ),
		vertex: { module: shader, entryPoint: "vs" },
		fragment: {
			module: shader,
			entryPoint: "fs",
			targets: [ {
				format,
				blend: additive ?
					{
						color: { srcFactor: "src-alpha", dstFactor: "one", operation: "add" },
						alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" }
					} :
					{
						color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
						alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
					}
			} ]
		},
		primitive: { topology: "triangle-list" },
		depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare }
	});
	const ready = Promise.all( [
		device.createRenderPipelineAsync( descriptor( "always" ) ),
		device.createRenderPipelineAsync( descriptor( "less-equal" ) ),
		device.createRenderPipelineAsync( descriptor( "always", true ) )
	] ).then( ( [overlay, world, additive] ) => {
		if ( !disposed ) {
			pipeline = overlay;
			worldPipeline = world;
			additivePipeline = additive;
		}
	} );
	/*
	================
	createStorage
	================
	*/
	function createStorage( records: number ) {
		return device.createBuffer( {
			label: "ui-instances",
			size: records * UI_RECORD_BYTES,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
	}
	// Records the instance buffer holds; it grows to the scene (prepare).
	let storageRecords = UI_INITIAL_RECORDS, recordWrites = 0, recordBytes = 0;
	let storage = createStorage( storageRecords );
	// The anchor rows and view placed labels name (world-labels.ts).
	const anchorRows = createUiAnchors( device, retire );
	const viewport = device.createBuffer( {
		label: "ui-viewport",
		size: 16,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	const sampler = device.createSampler( { magFilter: "linear", minFilter: "linear" } );
	const nearestSampler = device.createSampler( { magFilter: "nearest", minFilter: "nearest" } );
	const textures = new Map<string, {
		texture: GPUTexture;
		width: number;
		height: number;
		// What the slot costs the device: RGBA8, or the uploaded block size.
		bytes: number;
		format: GPUTextureFormat;
		// Portrait targets carry their format: the HDR stage can flip it.
		portrait?: GPUTextureFormat;
		// Created once per slot and returned by identity: the same view object
		// every call, instead of a fresh one per frame. (No other owner
		// compares this identity; the frame only uses it as a pass view.)
		view?: GPUTextureView;
	}>();
	// texture -> mask -> one bind group per sampler. Nested maps, not a joined
	// key: the per-quad lookup builds no string.
	const bindings = new Map<string, Map<string, { linear?: GPUBindGroup; nearest?: GPUBindGroup; }>>();
	const packed: (UiQuad | undefined)[] = [];
	// The glyph a packed record holds (-1 or unused for a plain quad).
	const packedGlyph: number[] = [];
	let values = new Float32Array( 0 ), uploaded = new Float32Array( 0 );

	function uploadRange( first: number, end: number ) {
		const changed = values.subarray( first, end );
		device.queue.writeBuffer( storage, first * FLOAT_BYTES, changed );
		recordWrites++;
		recordBytes += changed.byteLength;
		uploaded.set( changed, first );
	}
	const viewportValues = new Float32Array( 4 ), noMask = [ 0, 0, 1, 1 ] as const;
	// Whether the packed scene holds a staff nameplate layer or a sheet: only then does
	// the clock move, so a scene without one writes no uniform per frame.
	let animated = false;
	/*
	================
	writeViewport

	The scene's size, the output pixels per UI unit and, while a staff
	layer is packed, the clock; written only when one of them changed.
	================
	*/
	function writeViewport( scene: UiScene, pixelScale: number ) {
		const clock = animated ? (performance.now() / 1000) % FX_CLOCK_WRAP_SECONDS : 0;
		if (
			viewportValues[0] === scene.width && viewportValues[1] === scene.height &&
			viewportValues[2] === pixelScale && viewportValues[3] === Math.fround( clock )
		) return;
		viewportValues[0] = scene.width;
		viewportValues[1] = scene.height;
		viewportValues[2] = pixelScale;
		viewportValues[3] = clock;
		device.queue.writeBuffer( viewport, 0, viewportValues );
	}
	let last: UiScene | null = null, draws: readonly UiDraw[] = [], resourceRevision = 0, recordedResources = -1;
	/*
	================
	texture

	A native texture draws its first level. Block-compressed levels upload
	unchanged where the adapter samples BC and the extent is block-aligned
	(as device/images.ts does); elsewhere the level is decoded to RGBA8.
	================
	*/
	function texture( id: string, image: UiTexture | null ): boolean {
		if ( disposed ) return false;
		if ( !image ) {
			const released = textures.get( id );
			if ( released ) retire( released.texture );
			if ( textures.delete( id ) ) resourceRevision++;
			return true;
		}
		// A texture the residency budget cannot hold is refused, not fatal:
		// its quads draw absent, like one that has not loaded, and the
		// renderer retries it when the UI next changes (live 12-07: one
		// oversized custom plate ended the session as renderer_failed).
		if ( image.width > 4096 || image.height > 4096 ) return false;
		const native = "kind" in image ? image : null;
		if ( native ) validateNativeTexture( native );
		const blockBytes = native ? nativeTextureBlockBytes( native.format ) : 0;
		const compressed = native !== null && blockBytes > 0 &&
			device.features.has( nativeTextureFeature( native.format )! ) &&
			native.width % BLOCK_SIDE === 0 && native.height % BLOCK_SIDE === 0;
		const format: GPUTextureFormat = compressed ? native.format : "rgba8unorm";
		const bytes = compressed ?
			nativeTextureLevelBytes( native.format, native.width, native.height ) :
			image.width * image.height * 4;
		let slot = textures.get( id );
		if ( !slot || slot.width !== image.width || slot.height !== image.height || slot.format !== format ) {
			// Native HUD + Inventory + modal demand exceeds 256 small sprites (the
			// disconnect capture hit that cap at 26.3 MiB). Reserve 512 descriptors
			// for composed windows while retaining the independent 64 MiB limit.
			const resident = [ ...textures.values() ].reduce( ( sum, row ) => sum + row.bytes, 0 ) -
				(slot ? slot.bytes : 0);
			if ( (!slot && textures.size >= 512) || resident + bytes > UI_TEXTURE_BUDGET_BYTES ) return false;
			if ( slot ) retire( slot.texture );
			slot = {
				texture: device.createTexture( {
					label: "ui:" + id,
					size: [ image.width, image.height ],
					format,
					usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST |
						(compressed ? 0 : GPUTextureUsage.RENDER_ATTACHMENT)
				} ),
				width: image.width,
				height: image.height,
				bytes,
				format
			};
			textures.set( id, slot );
			resourceRevision++;
		}
		if ( "kind" in image ) {
			device.queue.writeTexture(
				{ texture: slot.texture },
				(compressed ? image.levels[0]! : decodeNativeTextureLevel( image, 0 )) as Uint8Array<ArrayBuffer>,
				{
					bytesPerRow: compressed ? (image.width / BLOCK_SIDE) * blockBytes : image.width * 4,
					rowsPerImage: compressed ? image.height / BLOCK_SIDE : image.height
				},
				[ image.width, image.height ]
			);
		} else if ( "data" in image ) {
			device.queue.writeTexture( { texture: slot.texture }, image.data, { bytesPerRow: image.width * 4 }, [
				image.width,
				image.height
			] );
		} else {
			const pixels = bitmapPixels?.( image );
			if ( pixels ) {
				device.queue.writeTexture(
					{ texture: slot.texture },
					pixels.data,
					{ bytesPerRow: pixels.width * 4 },
					[ pixels.width, pixels.height ]
				);
			} else {
				device.queue.copyExternalImageToTexture( { source: image, flipY: false }, { texture: slot.texture }, [
					image.width,
					image.height
				] );
			}
		}
		return true;
	}
	texture( "", { data: new Uint8ClampedArray( [ 255, 255, 255, 255 ] ), width: 1, height: 1, colorSpace: "srgb" } );
	return {
		ready,
		texture,
		/*
		================
		portraitTarget

		Inventory and mall have different native viewports. Retire both the target
		and its cached bindings when switching owners, before encoding any draws.
		================
		*/
		portraitTarget( id = "__portrait", width = 128, height = 128 ) {
			if (
				!Number.isInteger( width ) || !Number.isInteger( height ) || width < 1 || height < 1 || width > 4096 ||
				height > 4096
			) throw Error( "Invalid portrait extent" );
			const target = sceneFormat();
			let slot = textures.get( id );
			if ( !slot || slot.width !== width || slot.height !== height || slot.portrait !== target ) {
				if ( slot ) retire( slot.texture );
				slot = {
					texture: device.createTexture( {
						label: id,
						size: [ width, height ],
						format: target,
						// COPY_SRC lets the 3D viewer read a still back (readPortrait).
						usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT |
							GPUTextureUsage.COPY_SRC
					} ),
					width,
					height,
					bytes: width * height * 4,
					format: target,
					portrait: target
				};
				textures.set( id, slot );
				resourceRevision++;
			}
			slot.view ??= slot.texture.createView();
			return slot.view;
		},
		/*
		================
		readPortrait

		The portrait target's last rendered pixels as packed 8-bit RGBA, for
		the 3D viewer's still (port-only, portrait-readback.ts).
		================
		*/
		readPortrait( id: string ): Promise<PortraitPixels> {
			const slot = textures.get( id );
			if ( !slot?.portrait ) return Promise.reject( Error( "No portrait target " + id ) );
			return readPortraitPixels(
				device,
				{ label: id, texture: slot.texture, width: slot.width, height: slot.height, format: slot.format },
				retire
			);
		},
		/*
		================
		releasePortraits

		The HDR stage flipped the scene format: the cached portrait targets
		are in the old one, so they retire ahead of the next prepare.
		================
		*/
		releasePortraits() {
			for ( const [id, slot] of textures ) {
				if ( !slot.portrait ) continue;
				retire( slot.texture );
				textures.delete( id );
				resourceRevision++;
			}
		},
		/*
		================
		prepare
		================
		*/
		prepare( scene: UiScene | null, targetWidth = 0, anchors?: UiAnchors ): readonly UiDraw[] {
			recordWrites = recordBytes = 0;
			if ( !pipeline || !scene ) return [];
			// A camera move alone lands here: the anchor rows and view change,
			// the scene (and every record) stays. A replaced table needs new
			// bind groups, like a replaced texture.
			if ( anchorRows.write( anchors ) ) resourceRevision++;
			// The cache return writes the viewport too: a density change, and the
			// staff layers' clock, keep the same scene. Output pixels per UI unit; 0 when the caller does not say (the
			// shader then pads every quad, which is correct, only slower).
			const pixelScale = targetWidth > 0 ? targetWidth / scene.width : 0;
			if ( last === scene && recordedResources === resourceRevision ) {
				writeViewport( scene, pixelScale );
				return draws;
			}
			// One GPU record per plain quad and per glyph of a text run.
			const records = uiRecordCount( scene.quads );
			if ( scene.quads.length > UI_RECORD_LIMIT || records > UI_RECORD_LIMIT ) {
				throw new Error( "UI quad budget exceeded" );
			}
			if ( records > storageRecords ) {
				// A crowd's name tags outgrew the buffer: a larger one in powers of
				// two, every record packed again, and bind groups that name it.
				// The frame that may still name the old buffer destroys it.
				while ( storageRecords < records ) storageRecords *= 2;
				retire( storage );
				storage = createStorage( storageRecords );
				packed.length = 0;
				packedGlyph.length = 0;
				uploaded.fill( NaN );
				bindings.clear();
			} else if ( recordedResources !== resourceRevision ) bindings.clear();
			const needed = records * UI_RECORD_FLOATS;
			if ( values.length < needed ) {
				const capacity = 2 ** Math.ceil( Math.log2( Math.max( 1, records ) ) ) * UI_RECORD_FLOATS,
					next = new Float32Array( capacity );
				next.set( uploaded );
				uploaded = next;
				values = new Float32Array( capacity );
				values.set( uploaded );
			}
			// Compare complete runs as they close. Retain the immutable prefix
			// and allocate a replacement list only at the first differing run.
			let next: UiDraw[] | undefined;
			let runs = 0, runStart = 0, runCount = 0;
			let runLayer: UiDraw["layer"], runPipeline: GPURenderPipeline;
			function finishRun() {
				if ( !runCount || !previous ) return;
				const held = draws[runs];
				if (
					held && held.pipeline === runPipeline && held.layer === runLayer &&
					held.binding === previous && held.first === runStart && held.count === runCount
				) {
					next?.push( held );
				} else {
					next ??= draws.slice( 0, runs );
					next.push( {
						pipeline: runPipeline,
						binding: previous,
						first: runStart,
						count: runCount,
						layer: runLayer
					} );
				}
				runs++;
				runCount = 0;
			}
			let first = needed, lastChanged = -1;
			let previous: GPUBindGroup | null = null;
			let record = 0;
			animated = false;
			for ( let quadIndex = 0, quadList = scene.quads; quadIndex < quadList.length; quadIndex++ ) {
				const quad = quadList[quadIndex]!;
				if ( quad.fx || quad.sheet ) animated = true;
				const run = quad.run, count = run ? run.glyphs.length : 1;
				if ( count === 0 ) continue;
				// An absent image is not a solid-color primitive. Keep its draw absent until
				// the texture arrives; resourceRevision rebuilds the command list then.
				const textureId = quad.texture,
					maskKey = quad.mask?.texture ?? "",
					slot = textures.get( textureId ),
					mask = textures.get( maskKey );
				if ( !slot || !mask ) {
					for ( let i = 0; i < count; i++ ) packed[record + i] = undefined;
					record += count;
					finishRun();
					previous = null;
					continue;
				}
				let textureBindings = bindings.get( textureId );
				if ( !textureBindings ) {
					textureBindings = new Map();
					bindings.set( textureId, textureBindings );
				}
				let maskBindings = textureBindings.get( maskKey );
				if ( !maskBindings ) {
					maskBindings = {};
					textureBindings.set( maskKey, maskBindings );
				}
				const sampling = quad.sampling ?? "linear";
				let binding = maskBindings[sampling];
				if ( !binding ) {
					binding = device.createBindGroup( {
						layout: pipeline!.getBindGroupLayout( 0 ),
						entries: [
							{ binding: 0, resource: { buffer: storage } },
							{ binding: 1, resource: { buffer: viewport } },
							{ binding: 2, resource: slot.texture.createView() },
							{ binding: 3, resource: quad.sampling === "nearest" ? nearestSampler : sampler },
							{ binding: 4, resource: mask.texture.createView() },
							{ binding: 5, resource: { buffer: anchorRows.table() } },
							{ binding: 6, resource: { buffer: anchorRows.view() } }
						]
					} );
					maskBindings[sampling] = binding;
				}
				// UiQuad is an immutable publication. Projected labels replace only their
				// own records; retained HUD records keep the already packed GPU bytes. A
				// run's glyph i is the glyph quad expandTextRuns would make: the run's
				// fields with rect = origin + offset and the glyph's own uv.
				for ( let i = 0; i < count; i++ ) {
					const index = record + i;
					if ( packed[index] === quad && packedGlyph[index] === i ) continue;
					const at = index * UI_RECORD_FLOATS;
					if ( run ) {
						const glyph = run.glyphs[i]!;
						values[at] = quad.rect[0] + glyph.x;
						values[at + 1] = quad.rect[1] + glyph.y;
						values[at + 2] = glyph.width;
						values[at + 3] = glyph.height;
						values.set( glyph.uv, at + 4 );
					} else {
						values.set( quad.rect, at );
						values.set( quad.uv, at + 4 );
					}
					values.set( quad.color, at + 8 );
					values.set( quad.clip, at + 12 );
					values.set( quad.mask?.rect ?? noMask, at + 16 );
					// Nearest quads carry NEAREST_FLAG in the turn slot (the shader's
					// area sampling at fractional UI sizes reads it).
					values[at + 20] = (quad.uvTurn ?? 0) + (quad.sampling === "nearest" ? NEAREST_FLAG : 0) +
						(quad.tiled ? TILED_FLAG : 0) + layerCode( quad ) * STAFF_FX_UNIT;
					values[at + 21] = quad.alphaCutoff ?? 0;
					values[at + 22] = quad.rotation ?? 0;
					values[at + RECORD_DEPTH] = quad.anchorSlot !== undefined ?
						-(quad.anchorSlot + 1) :
						quad.depth ?? 0;
					values.set( rightLane( quad ), at + 24 );
					for ( let k = at; k < at + UI_RECORD_FLOATS; k++ ) {
						if ( values[k] !== uploaded[k] ) {
							// Labels and damage often bracket a large, unchanged HUD.
							// Bound queue traffic to four writes even with scattered edits.
							if (
								lastChanged >= 0 && k - lastChanged > HUD_GAP_FLOATS && recordWrites < MAX_RANGE_SPLITS
							) {
								uploadRange( first, lastChanged + 1 );
								first = k;
							} else first = Math.min( first, k );
							lastChanged = k;
						}
					}
					packed[index] = quad;
					packedGlyph[index] = i;
				}
				const inWorld = quad.depth !== undefined || quad.anchorSlot !== undefined;
				const layer = inWorld ? "world" : quad.layer,
					selectedPipeline = inWorld && quad.occlusion !== "none" ?
						worldPipeline! :
						quad.additive && !inWorld ?
						additivePipeline! :
						pipeline!;
				if ( binding !== previous || layer !== runLayer || selectedPipeline !== runPipeline! ) {
					finishRun();
					runStart = record;
					runLayer = layer;
					runPipeline = selectedPipeline;
				}
				runCount += count;
				previous = binding;
				record += count;
			}
			packed.length = records;
			packedGlyph.length = records;
			if ( lastChanged >= first ) uploadRange( first, lastChanged + 1 );
			finishRun();
			if ( next ) draws = next;
			else if ( runs < draws.length ) draws = draws.slice( 0, runs );
			last = scene;
			recordedResources = resourceRevision;
			// After packing, so a scene that first shows a staff layer
			// already reads the clock.
			writeViewport( scene, pixelScale );
			return draws;
		},
		/*
		================
		uploads

		What the last prepare wrote: quad records and anchor rows.
		================
		*/
		uploads(): UiUploads {
			const anchorUploads = anchorRows.uploads();
			return { recordWrites, recordBytes, anchorWrites: anchorUploads.writes, anchorBytes: anchorUploads.bytes };
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			for ( const slot of textures.values() ) slot.texture.destroy();
			textures.clear();
			bindings.clear();
			storage.destroy();
			viewport.destroy();
			anchorRows.dispose();
			draws = [];
			packed.length = 0;
			packedGlyph.length = 0;
			last = null;
		}
	};
}
