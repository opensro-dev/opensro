/*
===========================================================================

world-images.ts - the world's decoded textures, their GPU image draws and
picking masks

Decoded pixels are shared by path; GPU arrays are shared by their ordered
layers, keyed by imageDrawKey. A single path is its own key, so the
per-frame lookups (footprints, decal, flares, weather) allocate nothing.
The owner accounts every resident texture's bytes against the world
residency budget (world-scenes.ts reads bytes()).

A phone has no memory to hold every texture twice (#4545), so there
(spendPixels) a texture gives up its pixels once its image draw exists and
keeps its size and the picking mask made before. A spent path is asked for
again only when something new needs it: another image draw, a mask nobody
made yet, or a new device.

===========================================================================
*/
import type { NativeTexture } from "@/engine/contracts/texture";
import { freeBytes } from "@/engine/foundation/binary/free-bytes";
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
WorldImage

One resident texture: its accounted bytes, its pixels until they are spent,
and its picking mask once made.
================
*/
type WorldImage = { readonly size: number; source: WorldTexture | null; mask?: PickAlpha; };

/*
================
freeLevels

Gives back the pixels of a texture that is on the GPU.
================
*/
function freeLevels( texture: NativeTexture ) {
	for ( const level of texture.levels ) freeBytes( level );
}

/*
================
createWorldImages

readAlpha reads a bitmap's alpha back for picking; without it a bitmap
keeps the mask its worker decoded, or none. spendPixels releases a
texture's pixels once it is on the GPU.
================
*/
export function createWorldImages( readAlpha?: ( image: ImageBitmap ) => PickAlpha, spendPixels = false ) {
	const images = new Map<string, WorldImage>(), draws = new Map<string, ImageDraw>();
	let bytes = 0;

	/*
	================
	sourceOf

	A path's pixels, while they are held.
	================
	*/
	function sourceOf( path: string ): WorldTexture | undefined {
		return images.get( path )?.source ?? undefined;
	}

	/*
	================
	spend

	The pixels of paths are on the GPU: a phone releases them here.
	================
	*/
	function spend( paths: readonly string[] ) {
		if ( !spendPixels ) return;
		for ( const path of paths ) {
			const image = images.get( path );
			if ( !image?.source ) continue;
			closeTexture( image.source );
			if ( "kind" in image.source ) freeLevels( image.source );
			image.source = null;
		}
	}

	/*
	================
	drop

	Forgets a path's texture and its bytes.
	================
	*/
	function drop( path: string ) {
		const image = images.get( path );
		if ( !image ) return;
		bytes -= image.size;
		if ( image.source ) closeTexture( image.source );
		images.delete( path );
	}

	/*
	================
	cached

	The image draw at path, or one made from its pixels; undefined while
	neither is resident.
	================
	*/
	function cached( path: string, textures: ImageCommands, flat: boolean ): ImageDraw | undefined {
		let draw = draws.get( path );
		const source = sourceOf( path );
		if ( draw || !source ) return draw;
		draw = flat ? textures.upload( source, [ source ], false ) : textures.upload( source );
		draws.set( path, draw );
		spend( [ path ] );
		return draw;
	}

	/*
	================
	has

	Whether path can be drawn on its own: its pixels or its image draw.
	================
	*/
	function has( path: string ): boolean {
		return !!sourceOf( path ) || images.has( path ) && draws.has( path );
	}

	return {
		has,
		holdsPixels: ( path: string ) => !!sourceOf( path ),
		/*
		================
		lacking

		The paths of a group's ordered frames it cannot be admitted without:
		those whose pixels its image draw, or the mask picking reads
		(masked), still has to be made from.
		================
		*/
		lacking( paths: readonly string[], masked: boolean ): readonly string[] {
			const drawn = draws.has( imageDrawKey( paths ) );
			return paths.filter( path => {
				const image = images.get( path );
				return !image?.source && !(image && drawn && (!masked || image.mask));
			} );
		},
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
			return cached( path, textures, true );
		},
		/*
		================
		draw

		A resident path's image draw (flares, weather, stage images).
		================
		*/
		draw( textures: ImageCommands, path: string ): ImageDraw | undefined {
			return cached( path, textures, false );
		},
		/*
		================
		framesDraw

		The image draw of a group's ordered frames, none of them lacking.
		================
		*/
		framesDraw( textures: ImageCommands, paths: readonly string[] ): ImageDraw | undefined {
			if ( !paths.length ) return undefined;
			const key = imageDrawKey( paths );
			let draw = draws.get( key );
			if ( !draw ) {
				const frames = paths.map( path => images.get( path )!.source! );
				draw = textures.upload( frames[0]!, frames );
				draws.set( key, draw );
			}
			spend( paths );
			return draw;
		},
		/*
		================
		pickMask

		A resident path's picking mask, made once: a native texture decodes
		its first level, a bitmap is read back (readAlpha). Undefined while
		the path holds neither a mask nor pixels.
		================
		*/
		pickMask( path: string ): PickAlpha | undefined {
			const image = images.get( path ), texture = image?.source;
			if ( !image || image.mask || !texture ) return image?.mask;
			if ( "kind" in texture ) image.mask = nativePickAlpha( texture );
			else if ( readAlpha ) image.mask = readAlpha( texture );
			else throw new Error( "Missing picking readback capability" );
			return image.mask;
		},
		/*
		================
		canPick

		Whether path has a mask or one can be made now (native, or readAlpha).
		================
		*/
		canPick( path: string ): boolean {
			const image = images.get( path ), texture = image?.source;
			return !!image?.mask || !!texture && ("kind" in texture || !!readAlpha);
		},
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

		Admits a decoded texture at path with its accounted bytes, over the
		spent one it was asked for again; a mask decoded with it spares the
		main-thread readback.
		================
		*/
		add( path: string, image: WorldTexture, size: number, alpha?: PickAlpha ) {
			const made = images.get( path )?.mask;
			const decoded = !("kind" in image) && validPickAlpha( alpha, image.width, image.height ) ?
				alpha :
				undefined;
			drop( path );
			bytes += size;
			images.set( path, { source: image, size, mask: made ?? decoded } );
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
			for ( const path of images.keys() ) if ( !usedPaths.has( path ) ) drop( path );
		},
		/*
		================
		invalidate

		The device is gone: its image draws with it. Held pixels stay; a
		spent texture has none, so it is forgotten and asked for again.
		================
		*/
		invalidate() {
			draws.clear();
			for ( const [path, image] of images ) if ( !image.source ) drop( path );
		},
		/*
		================
		dispose
		================
		*/
		dispose( textures: ImageCommands | null ) {
			for ( const draw of draws.values() ) textures?.release( draw );
			draws.clear();
			for ( const path of images.keys() ) drop( path );
		}
	};
}

export type WorldImages = ReturnType<typeof createWorldImages>;
