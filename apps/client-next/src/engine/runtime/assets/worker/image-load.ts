/*
===========================================================================

image-load.ts - the asset worker's images

One image request from its bytes to a delivered bitmap: a guild crest,
a DXT1 surface or a PNG. A world texture's picking mask is read here,
off the main thread, when the request asks for it. A bitmap the caller
stopped wanting is closed, never delivered. Split from loader.ts, which
schedules the job and owns its slot.

===========================================================================
*/

import { decodeGuildCrest } from "@/engine/foundation/ui/guild-crest";
import { decodeDxt1 } from "@/engine/foundation/assets/dds";
import { pngBytes, DECODED_IMAGE_BYTES } from "@/engine/foundation/assets/image-budget";
import { rgbaPickAlpha, bitmapPickAlpha } from "@/engine/foundation/rendering/pick-alpha";
import type { Deliver, LoadRequest } from "./internal/loader-contract";

// A guild crest's side in pixels (guild-crest.ts).
const CREST_SIZE = 16;
// How an image becomes a bitmap: the shader sees the file's own values.
const BITMAP_OPTIONS: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

type PickAlpha = ReturnType<typeof rgbaPickAlpha>;

/*
================
ImageJob

One image request. open says whether the loader still runs and the
caller still wants the bitmap; deliver hands it over and ends its demand.
================
*/
export interface ImageJob {
	readonly request: LoadRequest;
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly open: () => boolean;
	readonly deliver: Deliver;
}

/*
================
decodedImage

The request's bitmap, and a DXT1 surface's picking mask, read from its
pixels before they become a bitmap.
================
*/
async function decodedImage( job: ImageJob ): Promise<{ image: ImageBitmap; alpha?: PickAlpha; }> {
	const { request, bytes } = job;
	if ( request.decode === "crest" ) {
		const pixels = new ImageData( decodeGuildCrest( bytes ), CREST_SIZE, CREST_SIZE );
		return { image: await createImageBitmap( pixels, BITMAP_OPTIONS ) };
	}
	if ( request.decode === "dds" ) {
		const decoded = decodeDxt1( bytes, DECODED_IMAGE_BYTES );
		const alpha = request.pickAlpha ? rgbaPickAlpha( decoded.width, decoded.height, decoded.pixels ) : undefined;
		const pixels = new ImageData( decoded.pixels, decoded.width, decoded.height );
		return { image: await createImageBitmap( pixels, BITMAP_OPTIONS ), alpha };
	}
	pngBytes( bytes );
	return { image: await createImageBitmap( new Blob( [ bytes ], { type: "image/png" } ), BITMAP_OPTIONS ) };
}

/*
================
loadImage

One crest, DXT1 or PNG request, delivered with its picking mask. A
PNG's mask is read from the bitmap, only once the caller still wants it.
================
*/
export async function loadImage( job: ImageJob ) {
	const { image, alpha: surfaceAlpha } = await decodedImage( job );
	if ( !job.open() ) {
		image.close();
		return;
	}
	const pngAlpha = job.request.decode === "png" && job.request.pickAlpha;
	const alpha = surfaceAlpha ?? (pngAlpha ? bitmapPickAlpha( image ) : undefined);
	job.deliver(
		{ kind: "image", id: job.request.id, image, ...(alpha ? { alpha } : {}) },
		alpha ? [ image, alpha.pixels.buffer ] : [ image ]
	);
}
