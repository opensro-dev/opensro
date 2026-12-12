/*
===========================================================================

model-load.ts - the asset worker's character and effect models

One character or effect request from its bytes to a delivered model. An
effect is named by its model address and reads its own published file,
that file's meshes and its images (#3951); nothing of one effect is
kept for the next. The images are decoded here, under the decoded image
budget: native mip blocks stay native, anything else becomes a bitmap,
and every buffer the page keeps is transferred, never copied. Encoded
PNGs stay in the worker and become collectible. The effect decoder is
this file's, so the effect catalogue is decoded here too. Split from
loader.ts, which schedules the job and owns its slot.

===========================================================================
*/

import { EFFECT_MESH_BYTES, effectMeshFile, effectProgramTarget } from "@/engine/foundation/assets/effect-programs";
import {
	decodeNativeTexture,
	NATIVE_TEXTURE_MIME,
	validateNativeTexture
} from "@/engine/foundation/assets/native-texture";
import { pngBytes, DECODED_IMAGE_BYTES } from "@/engine/foundation/assets/image-budget";
import { isNativeImageUrl } from "@/engine/foundation/assets/native-image-path";
import type { CharacterModel, CharacterSource } from "@/engine/contracts/character";
import type { WorldTexture } from "@/engine/contracts/texture";
import { createEffectDecoder } from "./effects/effects";
import type { CharacterModels, Deliver, LoadRequest, PackReads } from "./internal/loader-contract";

// One effect image read, and every image of one effect together.
const EFFECT_IMAGE_BYTES = 16 << 20;
const EFFECT_IMAGES_BYTES = 32 << 20;
// How an image becomes a bitmap: the shader sees the file's own values.
const BITMAP_OPTIONS: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

type NativeImage = ReturnType<typeof decodeNativeTexture>;

/*
================
ModelLoadPorts
================
*/
export interface ModelLoadPorts {
	readonly characterModel: CharacterModels;
	readonly packs: PackReads;
}

/*
================
ModelJob

One character or effect request. effectPath names an effect inside its
program; open says whether the loader still runs and the caller still
wants the result; deliver hands it over and ends its demand.
================
*/
export interface ModelJob {
	readonly request: LoadRequest;
	readonly url: URL;
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly effectPath: string;
	readonly signal: AbortSignal;
	readonly open: () => boolean;
	readonly deliver: Deliver;
}

/*
================
closeBitmaps

Releases the decoded bitmaps of a model that is not delivered; native
images own no browser resource.
================
*/
function closeBitmaps( images: WorldTexture[] ) {
	for ( const image of images ) if ( !("kind" in image) ) image.close();
}

/*
================
primitiveBuffers

The buffers of one primitive the page keeps.
================
*/
function primitiveBuffers( primitive: CharacterSource["primitives"][number] ) {
	const geometry = primitive.geometry;
	return [
		primitive.inverseBind,
		geometry.positions,
		geometry.normals,
		geometry.uvs,
		geometry.indices,
		geometry.joints,
		geometry.weights,
		geometry.transform
	].flatMap( view => view ? [ view.buffer as ArrayBuffer ] : [] );
}

/*
================
modelTransfers

Every buffer a delivered model moves to the page: native mip levels or
bitmaps, the primitives' geometry and the clips' channels.
================
*/
function modelTransfers( model: CharacterSource, images: WorldTexture[] ) {
	const transfers = new Set<Transferable>();
	for ( const image of images ) {
		if ( "kind" in image ) image.levels.forEach( level => transfers.add( level.buffer as ArrayBuffer ) );
		else transfers.add( image );
	}
	for ( const primitive of model.primitives ) {
		primitiveBuffers( primitive ).forEach( buffer => transfers.add( buffer ) );
	}
	for ( const clip of model.clips ) {
		clip.channels.forEach( channel => {
			transfers.add( channel.times.buffer as ArrayBuffer );
			transfers.add( channel.values.buffer as ArrayBuffer );
		} );
	}
	return transfers;
}

/*
================
decodedImageBytes

The model's images' decoded size, checked against the budget before
any bitmap is made.
================
*/
function decodedImageBytes( model: CharacterSource, nativeImages: (NativeImage | null)[] ) {
	return model.images.reduce(
		( sum, image, index ) =>
			sum + (nativeImages[index] ? validateNativeTexture( nativeImages[index]! ) : pngBytes( image.bytes )),
		0
	);
}

/*
================
createModelLoads
================
*/
export function createModelLoads( ports: ModelLoadPorts ) {
	const { characterModel, packs } = ports;
	// An effect request reads its own published file and that file's meshes
	// (#3951); nothing of one effect is kept for the next.
	const effects = createEffectDecoder();
	/*
	================
	effectImages

	An effect's images, read in its file's order under one budget. An
	archive effect image is a native container; a build-drawn one a PNG.
	================
	*/
	async function effectImages( job: ModelJob, paths: readonly string[] ) {
		const raw = [];
		let size = 0;
		for ( const path of paths ) {
			if ( !path.startsWith( "/assets/" ) || path.includes( ".." ) ) {
				throw new Error( "Invalid effect image path" );
			}
			const pixels = await packs.read( new URL( path, job.url.origin ), EFFECT_IMAGE_BYTES, job.signal );
			size += pixels.byteLength;
			if ( size > EFFECT_IMAGES_BYTES ) throw new Error( "Effect image transaction exceeds budget" );
			raw.push( { bytes: pixels, mime: isNativeImageUrl( path ) ? NATIVE_TEXTURE_MIME : "image/png" } );
		}
		return raw;
	}
	/*
	================
	effectMesh

	One mesh of an effect program, under its own cap.
	================
	*/
	function effectMesh( job: ModelJob, key: string ) {
		return packs.read( new URL( effectMeshFile( key ), job.url.origin ), EFFECT_MESH_BYTES, job.signal );
	}
	/*
	================
	effectModel

	An effect program, every mesh at once (in the file's order), and its
	images; an address with layers keeps only those (port-only, custom).
	================
	*/
	async function effectModel( job: ModelJob ): Promise<CharacterSource> {
		const layers = effectProgramTarget( job.url.hash.slice( 1 ) ).layers;
		const program = effects.layers( effects.program( job.bytes ), layers );
		const meshBytes = await Promise.all( program.meshes.map( key => effectMesh( job, key ) ) );
		const meshes = effects.meshes( program, meshBytes );
		const decoded = effects.model( program, meshes, job.effectPath );
		return { ...decoded.model, images: await effectImages( job, decoded.imagePaths ) };
	}
	/*
	================
	decodeImages

	The model's images, in order, into images. False, with every bitmap
	closed, when the job ended meanwhile.
	================
	*/
	async function decodeImages(
		job: ModelJob,
		model: CharacterSource,
		nativeImages: (NativeImage | null)[],
		images: WorldTexture[]
	) {
		for ( const [index, image] of model.images.entries() ) {
			images.push(
				nativeImages[index] ?? await createImageBitmap(
					new Blob( [ image.bytes as Uint8Array<ArrayBuffer> ], { type: image.mime } ),
					BITMAP_OPTIONS
				)
			);
			if ( job.open() ) continue;
			closeBitmaps( images );
			return false;
		}
		return true;
	}
	/*
	================
	load

	One character or effect model, delivered with its images. The page
	retains either native mip blocks or decoded bitmaps.
	================
	*/
	async function load( job: ModelJob ) {
		const model = job.request.decode === "effect" ?
			await effectModel( job ) :
			characterModel( job.bytes );
		const images: WorldTexture[] = [];
		try {
			const nativeImages = model.images.map( image =>
				image.mime === NATIVE_TEXTURE_MIME ? decodeNativeTexture( image.bytes ) : null
			);
			if ( decodedImageBytes( model, nativeImages ) > DECODED_IMAGE_BYTES ) {
				throw new Error( "Character images exceed decoded image budget" );
			}
			if ( !await decodeImages( job, model, nativeImages, images ) ) return;
			const transfers = modelTransfers( model, images );
			const delivered: CharacterModel = {
				...model,
				images: images.map( bitmap => ({ width: bitmap.width, height: bitmap.height }) )
			};
			job.deliver( { kind: "character", id: job.request.id, model: delivered, images }, [ ...transfers ] );
		} catch ( error ) {
			closeBitmaps( images );
			throw error;
		}
	}
	return {
		load,
		/*
		================
		effectCatalog

		The effect catalogue (effects.ts decode).
		================
		*/
		effectCatalog: ( bytes: Uint8Array ) => effects.decode( bytes )
	};
}
