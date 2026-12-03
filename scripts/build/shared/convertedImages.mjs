/*
===========================================================================

convertedImages.mjs - publish client images straight from the archives

A publisher names the public PNG the client requests, for example
"/assets/images/Media_extracted/icon/buf_effect.texture"; the image is
read from its archive entry through the game tree and written as the
native container (textures/gameImages.mjs gameImageTexture). There is no converted tree behind it any more:
the name maps to its game path by gameImages' rule (a plain name prefers a
TGA/BMP that shares the stem; "<stem>.ddj.texture" names that DDJ).

===========================================================================
*/
import path from "node:path";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { gameImageSource, gameImageTexture } from "../textures/gameImages.mjs";
import { NATIVE_IMAGE_SUFFIX } from "./assetPaths.mjs";
import { imagePublicRoot } from "../world/paths.mjs";
import { writeIntoPublicTree } from "./publicWrite.mjs";

const IMAGE_PUBLIC_PREFIX = "/assets/images/";
const IMAGE_SOURCES = /\.(ddj|dds|tga|dat|bmp)$/i;

/*
================
publishConvertedImage

Write one client image to its public path. A required image no archive
holds is an error: publishing without it would leave the client
requesting a missing file.
================
*/
export async function publishConvertedImage( publicPath ) {
	if ( !publicPath.startsWith( IMAGE_PUBLIC_PREFIX ) || !publicPath.endsWith( NATIVE_IMAGE_SUFFIX ) ) {
		throw new Error( `Not a client image path: ${publicPath}` );
	}
	const relative = publicPath.slice( IMAGE_PUBLIC_PREFIX.length );
	const tree = buildGameTree();
	const gamePath = await gameImageSource( relative, tree );
	if ( !gamePath ) throw new Error( `No archive holds the image behind ${publicPath}` );
	await writeIntoPublicTree( path.join( imagePublicRoot, relative ), gameImageTexture( gamePath, tree ) );
	return publicPath;
}

/*
================
convertedImageNames

The PNG names, relative to a public image folder
("/assets/images/<Archive>_extracted/<folder>/"), of the images its archive
folder holds: direct children only unless recursive. A DDJ whose stem a
TGA/BMP shares is named "<stem>.ddj.texture", as gameImages reads that name.
================
*/
export async function convertedImageNames( publicFolder, { recursive = false } = {} ) {
	if ( !publicFolder.startsWith( IMAGE_PUBLIC_PREFIX ) ) throw new Error( `Not an image folder: ${publicFolder}` );
	const relative = publicFolder.slice( IMAGE_PUBLIC_PREFIX.length ).replace( /\/$/, "" );
	const gameFolder = relative.replace( /^(\w+)_extracted\//, "$1/" );
	const inner = (await buildGameTree().files( gameFolder ))
		.filter( file => IMAGE_SOURCES.test( file ) )
		.map( file => file.slice( gameFolder.length + 1 ) )
		.filter( name => recursive || !name.includes( "/" ) );
	const stems = new Set( inner.filter( name => !/\.(ddj|dds)$/i.test( name ) ).map( stemOf ) );
	return inner.map( name =>
		/\.ddj$/i.test( name ) && stems.has( stemOf( name ) ) ?
			stemOf( name ) + ".ddj" + NATIVE_IMAGE_SUFFIX :
			stemOf( name ) + NATIVE_IMAGE_SUFFIX
	);
}

/*
================
stemOf
================
*/
function stemOf( name ) {
	return name.slice( 0, name.lastIndexOf( "." ) );
}

/*
================
convertedImageExists

Whether an archive holds the image behind a converted-image name
("<Archive>_extracted/<path>.texture", relative to the image root).
================
*/
export async function convertedImageExists( relative ) {
	return (await gameImageSource( relative.replaceAll( "\\", "/" ) )) !== null;
}

/*
================
writeConvertedImage

Write the container behind a published image name to target; false when no
archive holds it.
================
*/
export async function writeConvertedImage( relative, target ) {
	const tree = buildGameTree();
	const gamePath = await gameImageSource( relative.replaceAll( "\\", "/" ), tree );
	if ( !gamePath ) return false;
	await writeIntoPublicTree( target, gameImageTexture( gamePath, tree ) );
	return true;
}
