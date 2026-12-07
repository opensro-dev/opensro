/*
===========================================================================

texture-variants.ts - re-encoded textures for devices without BC

Port-only, not native. The retail textures are BC (DXT1/3/5) and the
client uploads them unchanged where the GPU samples BC. A device without
BC (iPhone, iPad, most Android) otherwise decodes every level to RGBA8:
four to eight times the memory, which is what ends a phone tab. With the
Experimental "Compressed textures" row on, such a device is served the
asset build's re-encoding of each texture in a format it does sample
(ASTC 4x4; ETC2 is defined, not built), published beside the original under
TEXTURE_VARIANT_ROOT so every path keeps one owning pack group.

The BC2 sources carry a second set (#2060): BC7, the same 8 bits a texel,
served to a device that samples BC only while the Experimental "BC7
textures" row is on. A path the BC7 set does not hold (every non-BC2
texture) serves its original, exactly as an absent ASTC variant does.

The asset build (scripts) and the asset worker read the same rules here.

===========================================================================
*/
// Relative: the asset build loads this module with plain node.
import { archiveImageRoot } from "./native-image-path.ts";

// Where a variant set is published: TEXTURE_VARIANT_ROOT + format + the
// original path below /assets.
export const TEXTURE_VARIANT_ROOT = "/assets/texture-variants/";
// The UI archive's images (icons, windows, minimap, launcher) have no
// variant: a device without BC decodes them on the CPU (native-texture.ts
// decodeNativeTextureLevel), so the packs carry no second copy of each.
// The UI archive whose images are excluded (native-image-path names its root).
const UI_IMAGE_ARCHIVE = "Media";

/*
================
TextureVariant

A published variant set. ASTC 4x4 is 8 bits a texel for every source;
ETC2 keeps BC1's 4 bits for colour textures (RGB8A1) and 8 for alpha;
BC7 is 8 bits a texel for the BC2 sources only (#2060).
================
*/
export type TextureVariant = "etc2" | "astc" | "bc7";

// The adapter features the choice reads (named as WebGPU names them).
export type TextureFeature = "texture-compression-bc" | "texture-compression-etc2" | "texture-compression-astc";

/*
================
textureVariantOrder

The sets the asset build publishes, in the order a device is served them.
ASTC 4x4 is built for devices without BC (scripts/build/textures): it is
what iPhone and iPad sample; BC7 is built for the BC2 sources (#2060).
ETC2 joins this list when its set is built; a set listed here but not
published would send such a device to paths that do not exist.
================
*/
export function textureVariantOrder(): readonly TextureVariant[] {
	return [ "bc7", "astc" ];
}

/*
================
textureVariantFeature

The WebGPU feature a variant set needs.
================
*/
export function textureVariantFeature( variant: TextureVariant ): TextureFeature {
	if ( variant === "bc7" ) return "texture-compression-bc";
	return variant === "etc2" ? "texture-compression-etc2" : "texture-compression-astc";
}

/*
================
chooseTextureVariant

The variant a device is served: a device that samples BC gets the BC7
set only while its own row is on (bc7Enabled) and the retail textures
otherwise; a device without BC gets the first published variant whose
feature it has, only while the compressed-textures switch (enabled)
is on. The two switches never cross: BC7 is not served for the
compressed-textures switch, nor ASTC to a device that samples BC.
================
*/
export function chooseTextureVariant(
	features: ReadonlySet<string>,
	enabled: boolean,
	bc7Enabled: boolean = false
): TextureVariant | null {
	if ( features.has( "texture-compression-bc" ) ) return bc7Enabled ? "bc7" : null;
	if ( !enabled ) return null;
	return textureVariantOrder().find( variant => features.has( textureVariantFeature( variant ) ) ) ?? null;
}

/*
================
textureVariantPath

The published path of path's variant, or null for a path that has none
(only native .texture containers under /assets/ are re-encoded, never a
UI image).
================
*/
export function textureVariantPath( path: string, variant: TextureVariant ): string | null {
	if ( !path.startsWith( "/assets/" ) || !path.endsWith( ".texture" ) || path.startsWith( TEXTURE_VARIANT_ROOT ) ) {
		return null;
	}
	if ( path.startsWith( archiveImageRoot( UI_IMAGE_ARCHIVE ) ) ) return null;
	return TEXTURE_VARIANT_ROOT + variant + path.slice( "/assets".length );
}

// Port-only, not native: the HD set (#2061). With the Experimental
// "HD textures" row on, the asset build's x2 AI-upscaled re-encoding of a
// world object texture is served instead of the retail texture. The set
// lives outside /assets (its own subtree, index and packs), so the
// default manifest and precache hold no HD bytes and the client learns
// of it only from the index it fetches when the row is switched on.

// Where the HD set is published: HD_TEXTURE_VARIANT_ROOT + format + the
// original path below /assets.
export const HD_TEXTURE_VARIANT_ROOT = "/hd/texture-variants/";

// The HD formats the asset build publishes: BC7 for a device that samples
// BC, ASTC 4x4 for one that does not. A device with neither keeps the
// retail textures.
export type HdTextureVariant = "bc7" | "astc";

/*
================
hdTextureVariantPath

The published path of path's HD variant, or null for a path that has
none (only native .texture containers under /assets/ are upscaled).
================
*/
export function hdTextureVariantPath( path: string, variant: HdTextureVariant ): string | null {
	if ( !path.startsWith( "/assets/" ) || !path.endsWith( ".texture" ) || path.startsWith( TEXTURE_VARIANT_ROOT ) ) {
		return null;
	}
	return HD_TEXTURE_VARIANT_ROOT + variant + path.slice( "/assets".length );
}

/*
================
chooseHdTextureVariant

The HD format a device is served: none where the switch is off or it
samples neither BC nor ASTC, else BC7 where it samples BC and ASTC where
it does not. The retail texture stays the fallback for every path the
HD set does not hold.
================
*/
export function chooseHdTextureVariant(
	features: ReadonlySet<string>,
	enabled: boolean
): HdTextureVariant | null {
	if ( !enabled ) return null;
	if ( features.has( "texture-compression-bc" ) ) return "bc7";
	if ( features.has( "texture-compression-astc" ) ) return "astc";
	return null;
}
