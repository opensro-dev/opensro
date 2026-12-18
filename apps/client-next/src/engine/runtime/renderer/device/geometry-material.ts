/*
===========================================================================

geometry-material.ts - a draw's material: pipeline state, uniform layout
and its per-frame writers

Owns how a Geometry material becomes a draw's pipeline state and its
material uniform (the words the geometry shaders read, in order), the
images a material requires, and the writers that change a uniform after
upload: material colours, the texture transform, the equipment glow and
D3DRS_TEXTUREFACTOR.

A material uploaded with dynamicMaterial (a character primitive with a
material clock) lives in a staged slab set: its per-frame updates land in
a CPU mirror, and flushMaterials sends them in one write a slab before
each frame submit. Every other material is written once and its rare
updates go straight to the queue.

===========================================================================
*/
import { D3DBLEND_SRCCOLOR, D3DBLEND_ZERO, type BlendPair } from "@/engine/foundation/rendering/blend-state";
import { dungeonHeightFog } from "@/engine/foundation/rendering/dungeon-fog";
import { packMultiTexture } from "@/engine/foundation/rendering/multi-texture";
import { packTextureStage } from "@/engine/foundation/rendering/texture-stage";
import type { Geometry } from "@/engine/contracts/geometry";
import type { GeometryDraw, ImageDraw } from "../internal/gpu-contract";
import type { createStagedSlabs } from "./buffer-slabs";
import { DEFAULT_BLEND, type GeometryPipelineState } from "./pipelines";
import { liveMeta, MATRIX_FLOATS, type Binding, type DrawRegistry, type DrawStores } from "./geometry-types";

// policy.y, the local fog a material carries; the shader tests above 1.5.
const LOCAL_FOG_LINEAR = 1;
const LOCAL_FOG_SHADER = 2;
// The colour a material without one draws with (rgba).
const DEFAULT_COLOR = [ 0.75, 0.78, 0.82, 1 ] as const;
const WHITE_RGB = [ 1, 1, 1 ] as const;
const WHITE_RGBA = [ 1, 1, 1, 1 ] as const;
// D3DCMP_GREATEREQUAL: the alpha test a material names none for.
const ALPHA_COMPARE_DEFAULT = 7;
// An instanceFade material fades by instance (2), an objectFade one by
// object (1).
const FADE_INSTANCE = 2;
const FADE_OBJECT = 1;
// A fog colour's channels in its packed 0xRRGGBB word.
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
const CHANNEL_MASK = 255;
// The fog block's words when the material has no fog, and the height fog
// terms it carries (dungeonHeightFog: two terms, then the slope).
const FOG_WORDS = 8;
const HEIGHT_FOG_TERMS = 2;
const HEIGHT_FOG_SLOPE = 2;
// The second sky (sky 2) keeps the depth test when culled.
const SECOND_SKY = 2;
// Byte offsets into the uniform: the diffuse colour, the ambient colour,
// the texture transform (two vec4) and the equipment glow (two vec4).
const DIFFUSE_BYTES = 0;
const AMBIENT_BYTES = 128;
const TEXTURE_TRANSFORM_BYTES = 144;
const GLOW_BYTES = 192;
// The texture factor is the row before the multi-texture row, the last.
const TEXTURE_FACTOR_FROM_END = 32;
// skin.x, the bone palette's stride a row (boneWords): word 8 of surfaceWords.
const PALETTE_STRIDE_WORD = 8;
// updateMaterialColors flags: the ambient colour, the diffuse colour.
const AMBIENT_FLAG = 1;
const DIFFUSE_FLAG = 2;
// The equipment glow's gains, and its vec4 pair's words.
const GLOW_GAIN_NORMAL = 1;
const GLOW_GAIN_DOUBLE = 2;
const GLOW_FLOATS = 8;
const GLOW_GAIN = 3;
const GLOW_UV = 4;
const GLOW_ALPHA_TEST = 6;
const GLOW_PAD = 7;
// Input sizes: rgb, rgba, a uv and the texture transform's two vec4.
const RGB_FLOATS = 3;
const RGBA_FLOATS = 4;
const UV_FLOATS = 2;
const TEXTURE_TRANSFORM_FLOATS = 8;

// Keep the existing fog policy word. Both nonzero modes disable fog.
const NO_FOG = 1;
const SOFT_BILLBOARD = 2;

type Material = Geometry["material"];
type MaterialRecord = { dynamicMaterial: boolean; material: Binding; stores: Pick<DrawStores, "material">; };

/*
================
geometryPipelineState

The pipeline state a material draws with. Blending follows the material's
D3D pair (SRCALPHA/INVSRCALPHA when it names none); a lightmap multiplies
(ZERO/SRCCOLOR). Depth writes follow the material, else a blended draw
writes depth only as a fading object or a decal, as the old pipeline
classes did. Sky, deferred particles and ground decals draw without the
depth test (the second sky, culled, keeps it).
================
*/
export function geometryPipelineState( mat: Material ): GeometryPipelineState {
	const cull = !!mat && !mat.doubleSided;
	if ( mat?.groundDecal ) return { blend: DEFAULT_BLEND, cull, depthWrite: false, depthCompare: "always" };
	const fade = !!(mat?.objectFade || mat?.instanceFade);
	const blend: BlendPair | null = mat?.lightmap ?
		{ source: D3DBLEND_ZERO, destination: D3DBLEND_SRCCOLOR } :
		mat?.blend || fade || mat?.decal || mat?.sky ?
		mat.blendPair ?? DEFAULT_BLEND :
		null;
	const writes = mat?.depthWrite ?? ((!blend || fade || !!mat?.decal) && !mat?.sky && !mat?.lightmap);
	if ( mat?.deferredParticle ) return { blend, cull, depthWrite: false, depthCompare: "always" };
	const untested = !!mat?.sky && !(mat.sky === SECOND_SKY && cull);
	return { blend, cull, depthWrite: writes, depthCompare: untested ? "always" : "less-equal" };
}

/*
================
clampedSampling

The Alexandria foliage cards have a transparent left border opposite a
mostly opaque right border. Wrapping blends them into a vertical seam.
Only single-image cutouts with unit UVs can opt in. Bark repeats.
================
*/
export function clampedSampling( mat: Material, uvs?: Float32Array ): boolean {
	if ( mat?.groundDecal ) return false;
	if ( mat?.lightmap || mat?.decal ) return true;
	if (
		!mat?.objectFade || !mat.alphaCutoff || !mat.doubleSided || !uvs?.length ||
		!mat.texture?.includes( "/tree/" ) || mat.uvVelocity || mat.uvAtlas
	) return false;
	for ( const uv of uvs ) {
		if ( uv < 0 || uv > 1 ) return false;
	}
	return true;
}

/*
================
checkMaterialImages

Refuses a material whose required second image is missing: a
reflection's environment, an object lightmap (with its UVs), or a
MultiTex stage's own texture, which cannot double as any of those.
================
*/
export function checkMaterialImages( data: Geometry, environmentImage: ImageDraw | undefined ) {
	const mat = data.material;
	if ( mat?.environmentReflection && !environmentImage ) {
		throw Error( "Reflective material requires its owned environment texture" );
	}
	if ( mat?.objectLightmap && (!environmentImage || !data.maskUVs && !data.vertices) ) {
		throw Error( "Lightmapped material requires its lightmap texture and UVs" );
	}
	if ( !mat?.multiTexture ) return;
	if ( !environmentImage || mat.environmentReflection || mat.objectLightmap || mat.water ) {
		throw Error( "Multi-texture material requires its own second texture" );
	}
}

/*
================
boneWords

The bones word: a shared pose's negative matrix count, else the matrices
each instance owns; 0 without bones.
================
*/
function boneWords( data: Geometry, count: number ): number {
	if ( !data.bones ) return 0;
	const matrices = data.bones.length / MATRIX_FLOATS;
	return data.material?.sharedPose ? -matrices : matrices / Math.max( 1, count );
}

/*
================
fogWords

The local fog block: colour (rgb), near and far planes, intensity and
the height fog's first two terms; zeros without fog.
================
*/
function fogWords( mat: Material ): number[] {
	const fog = mat?.fog;
	if ( !fog ) return new Array<number>( FOG_WORDS ).fill( 0 );
	return [
		((fog.color >>> RED_SHIFT) & CHANNEL_MASK) / CHANNEL_MASK,
		((fog.color >>> GREEN_SHIFT) & CHANNEL_MASK) / CHANNEL_MASK,
		(fog.color & CHANNEL_MASK) / CHANNEL_MASK,
		fog.nearPlane,
		fog.farPlane,
		fog.intensity,
		...dungeonHeightFog( fog ).slice( 0, HEIGHT_FOG_TERMS )
	];
}

/*
================
surfaceWords

Words 0..23: colour, alpha cutoff, lighting, terrain, stage factor,
bones, lightmap, water, sky, the reserved vec4, the object light, fades,
fog switches, texture alpha and the instance tint.
================
*/
function surfaceWords( data: Geometry, count: number ): number[] {
	const mat = data.material;
	return [
		...(mat?.color ?? DEFAULT_COLOR),
		mat?.alphaCutoff ?? 0,
		mat?.unlit === false ? 0 : 1,
		mat?.terrain ? 1 : 0,
		mat?.stageFactor ?? 1,
		boneWords( data, count ),
		mat?.lightmap ? 1 : 0,
		mat?.water ? 1 : 0,
		mat?.sky ?? 0,
		1,
		1,
		0,
		0,
		mat?.objectLight ?? 1,
		mat?.objectLight !== undefined ? 1 : 0,
		mat?.instanceFade ? FADE_INSTANCE : mat?.objectFade ? FADE_OBJECT : 0,
		mat?.fadeAlphaOnly ? 1 : 0,
		mat?.softBillboard ? SOFT_BILLBOARD : mat?.fogDisabled ? NO_FOG : 0,
		mat?.fog ? (mat.fog.linear ? LOCAL_FOG_LINEAR : LOCAL_FOG_SHADER) : 0,
		mat?.textureAlpha === false ? 1 : 0,
		mat?.instanceMaterialTint ? 1 : 0
	];
}

/*
================
reflectionWords

Words 32..55: the ambient colour (byte AMBIENT_BYTES), surface alpha, the
identity texture transform (byte TEXTURE_TRANSFORM_BYTES), the
reflection, the alpha test, the world flag, water reflection, and the
equipment glow's two vec4 (byte GLOW_BYTES), zero until written.
================
*/
function reflectionWords( data: Geometry, environmentImage: ImageDraw | undefined ): number[] {
	const mat = data.material;
	return [
		...(mat?.ambient ?? WHITE_RGB),
		mat?.surfaceAlpha ? 1 : 0,
		1,
		0,
		0,
		0,
		0,
		1,
		0,
		0,
		mat?.environmentReflection ?? 0,
		mat?.alphaCompare ?? ALPHA_COMPARE_DEFAULT,
		// Port-only, not native: reflection.z admits world-space
		// receivers; portrait/doll coordinates belong to another scene.
		data.world === true ? 1 : 0,
		mat?.water && environmentImage ? 1 : 0,
		...new Array<number>( GLOW_FLOATS ).fill( 0 )
	];
}

/*
================
stageWords

The texture stage, the stage policy, D3DRS_TEXTUREFACTOR and the
ModDataMultiTex row, last.
================
*/
function stageWords( mat: Material ): number[] {
	return [
		...packTextureStage( mat?.textureStage ),
		// The stage policy: x, DIFFUSE is the BSR shader's oD0; y, the
		// draw blends nothing, so its surviving pixels are opaque; z, stage 1
		// is the object's lightmap (binding 8 at the second UV set); w, the
		// slope of the block's height fog.
		mat?.shaderDiffuse ? 1 : 0,
		geometryPipelineState( mat ).blend ? 0 : 1,
		mat?.objectLightmap ? 1 : 0,
		mat?.fog ? dungeonHeightFog( mat.fog )[HEIGHT_FOG_SLOPE] : 0,
		// D3DRS_TEXTUREFACTOR, read by a stage's TFACTOR argument.
		...(mat?.textureFactor ?? WHITE_RGBA),
		// The ModDataMultiTex stage and which texture the moved uv reaches.
		...packMultiTexture( {
			multiTexture: mat?.multiTexture,
			animated: !!(mat?.uvVelocity || mat?.uvAtlas),
			textureAnimationStage: mat?.textureAnimationStage
		} )
	];
}

/*
================
packMaterial

The material uniform of data drawn count times.
================
*/
export function packMaterial( data: Geometry, count: number, environmentImage: ImageDraw | undefined ): Float32Array {
	return new Float32Array( [
		...surfaceWords( data, count ),
		...fogWords( data.material ),
		...reflectionWords( data, environmentImage ),
		...stageWords( data.material )
	] );
}

/*
================
textureFactorOffset

The TEXTUREFACTOR row's byte offset in a packed material uniform.
================
*/
export function textureFactorOffset( material: Float32Array ): number {
	return material.byteLength - TEXTURE_FACTOR_FROM_END;
}

/*
================
paletteStride

A packed material uniform's skin.x: matrices a row when each row reads
its palette from its row index, negative for a shared pose, 0 unskinned.
No runtime writer changes it after packMaterial.
================
*/
export function paletteStride( material: Float32Array ): number {
	return material[PALETTE_STRIDE_WORD]!;
}

/*
================
finiteUnit
================
*/
function finiteUnit( values: Float32Array ): boolean {
	for ( let i = 0; i < values.length; i++ ) {
		const v = values[i]!;
		if ( !(Number.isFinite( v ) && v >= 0 && v <= 1) ) return false;
	}
	return true;
}

/*
================
finite
================
*/
function finite( values: Float32Array ): boolean {
	for ( let i = 0; i < values.length; i++ ) if ( !Number.isFinite( values[i] ) ) return false;
	return true;
}

/*
================
createMaterialWriter
================
*/
export function createMaterialWriter(
	registry: DrawRegistry,
	current: () => GPUDevice,
	dynamicSlabs: ReturnType<typeof createStagedSlabs>
) {
	// updateEquipmentGlow's packed vec4 pair, reused by every call.
	const glowUniform = new Float32Array( GLOW_FLOATS );

	/*
	================
	writeMaterial

	data at byte at of the draw's material uniform: into the staged mirror
	for a dynamic material, straight to the queue for a static one (a caller
	that updates a material it did not upload as dynamic still gets its
	bytes, as before).
	================
	*/
	function writeMaterial( meta: MaterialRecord, at: number, data: Float32Array ) {
		if ( meta.dynamicMaterial ) {
			dynamicSlabs.write( meta.stores.material, data, data.byteLength, at );
			return;
		}
		const bytes = data as Float32Array<ArrayBuffer>;
		current().queue.writeBuffer( meta.material.buffer, meta.material.offset + at, bytes );
	}

	return {
		/*
		================
		updateTextureFactor

		The draw's D3DRS_TEXTUREFACTOR (rgba in [0, 1]), as a material
		modifier's pulse sets it each tick.
		================
		*/
		updateTextureFactor( draw: GeometryDraw, rgba: Float32Array ) {
			const meta = liveMeta( registry, draw, "Unknown geometry draw" );
			if ( rgba.length !== RGBA_FLOATS || !finiteUnit( rgba ) ) throw Error( "Invalid texture factor" );
			writeMaterial( meta, meta.textureFactorOffset, rgba );
		},
		/*
		================
		updateMaterialColors
		================
		*/
		updateMaterialColors( draw: GeometryDraw, rgb: Float32Array, flags: number ) {
			const meta = liveMeta( registry, draw, "Unknown geometry draw" );
			if ( rgb.length !== RGB_FLOATS || !finite( rgb ) ) throw Error( "Invalid material colors" );
			if ( flags & DIFFUSE_FLAG ) writeMaterial( meta, DIFFUSE_BYTES, rgb );
			if ( flags & AMBIENT_FLAG ) writeMaterial( meta, AMBIENT_BYTES, rgb );
		},
		/*
		================
		updateEquipmentGlow
		================
		*/
		updateEquipmentGlow(
			draw: GeometryDraw,
			color: Float32Array,
			uv: Float32Array,
			gain: number,
			alphaTest: boolean,
			enabled: boolean
		) {
			const meta = liveMeta( registry, draw, "Unknown geometry draw" );
			const shaped = color.length === RGB_FLOATS && uv.length === UV_FLOATS;
			const gained = gain === GLOW_GAIN_NORMAL || gain === GLOW_GAIN_DOUBLE;
			if ( !shaped || !finite( color ) || !finite( uv ) || !gained ) {
				throw Error( "Invalid equipment glow uniforms" );
			}
			glowUniform.set( color );
			glowUniform[GLOW_GAIN] = enabled ? gain : 0;
			glowUniform.set( uv, GLOW_UV );
			glowUniform[GLOW_ALPHA_TEST] = alphaTest ? 1 : 0;
			glowUniform[GLOW_PAD] = 0;
			writeMaterial( meta, GLOW_BYTES, glowUniform );
		},
		/*
		================
		updateTextureTransform
		================
		*/
		updateTextureTransform( draw: GeometryDraw, matrix: Float32Array ) {
			const meta = liveMeta( registry, draw, "Unknown geometry draw" );
			if ( matrix.length !== TEXTURE_TRANSFORM_FLOATS || !finite( matrix ) ) {
				throw Error( "Invalid texture transform" );
			}
			writeMaterial( meta, TEXTURE_TRANSFORM_BYTES, matrix );
		}
	};
}

export type MaterialWriter = ReturnType<typeof createMaterialWriter>;
