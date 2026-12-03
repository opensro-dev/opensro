/*
===========================================================================

bootImages.mjs - the boot art as web images

index.html and loading.css draw the logo, "now loading", the loading frame
and its gauge before any script runs. A browser draws only web images from
HTML and CSS, never the native .texture container every other archive
image is published as, so these few are published as PNG at the URLs the
client names (foundation/assets/native-assets.ts bootAssetUrls, the one
list). Their .texture forms are published by the resinfo publishers as
before; the two never share a name.

===========================================================================
*/
import path from "node:path";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { gameImagePngSync, gameImageSource } from "../textures/gameImages.mjs";
import { NATIVE_IMAGE_SUFFIX } from "./assetPaths.mjs";
import { imagePublicRoot } from "../world/paths.mjs";
import { writeIntoPublicTree } from "./publicWrite.mjs";
import { bootAssetUrls } from "../../../apps/client-next/src/engine/foundation/assets/native-assets.ts";

// The URL root of the public image tree.
const IMAGE_PUBLIC_PREFIX = "/assets/images/";
// The web-image extension the boot URLs end in.
const BOOT_EXTENSION = ".png";

/*
================
publishBootImages

Write each boot image as PNG from its archive entry; returns the count.
A boot image no archive holds is an error: the first screen would be
missing it.
================
*/
export async function publishBootImages() {
	const tree = buildGameTree();
	const urls = bootAssetUrls();
	for ( const url of urls ) {
		if ( !url.startsWith( IMAGE_PUBLIC_PREFIX ) || !url.endsWith( BOOT_EXTENSION ) ) {
			throw Error( `Not a boot image URL: ${url}` );
		}
		const relative = url.slice( IMAGE_PUBLIC_PREFIX.length );
		const nativeName = relative.slice( 0, -BOOT_EXTENSION.length ) + NATIVE_IMAGE_SUFFIX;
		const gamePath = await gameImageSource( nativeName, tree );
		if ( !gamePath ) throw Error( `No archive holds the boot image ${url}` );
		await writeIntoPublicTree( path.join( imagePublicRoot, relative ), gameImagePngSync( gamePath, tree ) );
	}
	return urls.length;
}
