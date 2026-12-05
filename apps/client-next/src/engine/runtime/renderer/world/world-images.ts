/*
===========================================================================

world-images.ts - the world's decoded textures, their GPU image draws and
picking masks

Decoded pixels are shared by path; GPU arrays are shared by their ordered
layers, keyed by imageDrawKey. A single path is its own key, so the
per-frame lookups (footprints, decal, flares, weather) allocate nothing.
The owner accounts every resident texture's bytes against the world
residency budget (world-scenes.ts reads bytes()).

===========================================================================
*/
import type { WorldTexture } from "@/engine/contracts/texture";
import type { ImageCommands, ImageDraw } from "@/engine/runtime/renderer/internal/gpu-contract";
import { nativePickAlpha, validPickAlpha } from "@/engine/foundation/rendering/pick-alpha";
import type { PickAlpha } from "@/engine/foundation/rendering/picking";
import { imageDrawKey } from "./world-groups";

// A resident texture's accounted bytes per pixel: RGBA plus a mip share.
const BYTES_PER_PIXEL = 5;

/*
================
closeTexture

A bitmap's pixels are released; a native texture holds no handle.
================
*/
export function closeTexture( image: WorldTexture ) {
	if ( !("kind" in image) ) image.close();
}

/*
================
createWorldImages

readAlpha reads a bitmap's alpha back for picking; without it a bitmap
keeps the mask its worker decoded, or none.
================
*/
export function createWorldImages( readAlpha?: ( image: ImageBitmap ) => PickAlpha ) {
	const images = new Map<string, { source: WorldTexture; }>(), draws = new Map<string, ImageDraw>();
	const alphaMasks = new WeakMap<WorldTexture, PickAlpha>();
	let bytes = 0;

	/*
	================
	cached

	The image draw at key, or one made by upload.
	================
	*/
	function cached( key: string, textures: ImageCommands, source: WorldTexture, flat: boolean ): ImageDraw {
		let draw = draws.get( key );
		if ( draw ) return draw;
		draw = flat ? textures.upload( source, [ source ], false ) : textures.upload( source );
		draws.set( key, draw );
		return draw;
	}

	return {
		has: ( path: string ) => images.has( path ),
		source: ( path: string ): WorldTexture | undefined => images.get( path )?.source,
		drawOf: ( key: string ): ImageDraw | undefined => draws.get( key ),
		bytes: () => bytes,
		/*
		================
		flatDraw

		A path's single-level image draw (decals, footprints, blob shadows),
		or undefined while its pixels are not resident.
		================
		*/
		flatDraw( textures: ImageCommands, path: string ): ImageDraw | undefined {
			const source = images.get( path )?.source;
			return source ? cached( path, textures, source, true ) : undefined;
		},
		/*
		================
		draw

		A resident path's image draw (flares, weather, stage images).
		================
		*/
		draw( textures: ImageCommands, path: string ): ImageDraw | undefined {
			const source = images.get( path )?.source;
			return source ? cached( path, textures, source, false ) : undefined;
		},
		/*
		================
		framesDraw

		The image draw of a group's ordered frames, every one resident.
		================
		*/
		framesDraw( textures: ImageCommands, paths: readonly string[] ): ImageDraw | undefined {
			if ( !paths.length ) return undefined;
			const key = imageDrawKey( paths );
			let draw = draws.get( key );
			if ( draw ) return draw;
			const frames = paths.map( path => images.get( path )!.source );
			draw = textures.upload( frames[0]!, frames );
			draws.set( key, draw );
			return draw;
		},
		/*
		================
		pickMask

		A resident texture's picking mask, made once: a native texture decodes
		its first level, a bitmap is read back (readAlpha).
		================
		*/
		pickMask( texture: WorldTexture ): PickAlpha {
			let alpha = alphaMasks.get( texture );
			if ( alpha ) return alpha;
			if ( "kind" in texture ) alpha = nativePickAlpha( texture );
			else if ( readAlpha ) alpha = readAlpha( texture );
			else throw new Error( "Missing picking readback capability" );
			alphaMasks.set( texture, alpha );
			return alpha;
		},
		/*
		================
		canPick

		Whether a texture's mask can be made now (native, or readAlpha).
		================
		*/
		canPick: ( texture: WorldTexture ) => "kind" in texture || !!readAlpha,
		/*
		================
		sizeOf

		A texture's accounted bytes; NaN-safe callers check the integer.
		================
		*/
		sizeOf: ( image: WorldTexture ) => image.width * image.height * BYTES_PER_PIXEL,
		/*
		================
		add

		Admits a decoded texture at path with its accounted bytes; a mask
		decoded with it spares the main-thread readback.
		================
		*/
		add( path: string, image: WorldTexture, size: number, alpha?: PickAlpha ) {
			bytes += size;
			images.set( path, { source: image } );
			if ( !("kind" in image) && validPickAlpha( alpha, image.width, image.height ) ) {
				alphaMasks.set( image, alpha );
			}
		},
		/*
		================
		collect

		Releases every image draw whose key is unused and every texture whose
		path is unused.
		================
		*/
		collect( textures: ImageCommands, usedDraws: ReadonlySet<string>, usedPaths: ReadonlySet<string> ) {
			for ( const [key, draw] of draws ) {
				if ( usedDraws.has( key ) ) continue;
				textures.release( draw );
				draws.delete( key );
			}
			for ( const [path, image] of images ) {
				if ( usedPaths.has( path ) ) continue;
				bytes -= image.source.width * image.source.height * BYTES_PER_PIXEL;
				closeTexture( image.source );
				images.delete( path );
			}
		},
		/*
		================
		invalidate

		The device is gone: its image draws with it; the pixels stay.
		================
		*/
		invalidate() {
			draws.clear();
		},
		/*
		================
		dispose
		================
		*/
		dispose( textures: ImageCommands | null ) {
			for ( const draw of draws.values() ) textures?.release( draw );
			draws.clear();
			for ( const image of images.values() ) closeTexture( image.source );
			images.clear();
			bytes = 0;
		}
	};
}

export type WorldImages = ReturnType<typeof createWorldImages>;
