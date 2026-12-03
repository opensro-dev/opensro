/*
===========================================================================

native-image-path.ts - the one owner of archive image URLs

Every image the client requests out of a game archive (a texture in
Media.pk2, a weather texture in Map.pk2, ...) is spelled here: the
caller names the game file and this module alone knows the published
URL root and extension. The build publishes each archive image as
/assets/images/<Archive>_extracted/<inner>.texture (the native NTX
container, asset schema 6; the #5302 flip changed only this file).
Images the build draws itself (cursors, crests, portraits, stitched
dungeon pages, world-map masks) are not archive images and stay with
their owners.

===========================================================================
*/

// The URL root every published archive image hangs under (the build's
// public image tree).
const IMAGE_URL_ROOT = "/assets/images/";
// The suffix the publisher appends to an archive's name for its image
// tree (Media -> Media_extracted), from the extracted layout the build
// publishes.
const EXTRACTED_SUFFIX = "_extracted";
// The extension an archive image is published under: the native
// container (header + the archive's own blocks), asset schema 6.
const IMAGE_EXTENSION = ".texture";
// The few images under an archive root the build publishes as PNG: the
// boot art index.html and loading.css draw before any script runs (a
// browser draws only web images there; scripts/build/shared/bootImages.mjs)
// and port-only art that has no archive source (cifResources.mjs
// PORT_GUIDE_IMAGES).
const PNG_IMAGE_EXTENSION = ".png";
// The extensions a caller's game path or a published URL may end in:
// the archive's own (.ddj, .dds) and the published forms (.png, .texture).
// Only these are dropped, so a dotted file name keeps its dots.
const KNOWN_EXTENSIONS = [ ".ddj", ".dds", ".png", ".texture" ] as const;

/*
================
knownExtension

The known extension a path ends in (ASCII case folded), or "".
================
*/
function knownExtension( path: string ): string {
	const lower = path.toLowerCase();
	return KNOWN_EXTENSIONS.find( extension => lower.endsWith( extension ) ) ?? "";
}

/*
================
dropExtension

The path without its known extension; any other dot stays.
================
*/
function dropExtension( path: string ): string {
	return path.slice( 0, path.length - knownExtension( path ).length );
}

/*
================
imageStem

The published URL of a game file without its extension: the first path
segment names the archive, the rest is the file inside it. Only the
final extension is dropped; the caller's spelling (case, folders) is
published exactly as named, so a stem the caller already knows may be
passed with or without its game extension.
================
*/
function imageStem( gamePath: string ): string {
	const slash = gamePath.indexOf( "/" );
	const archive = gamePath.slice( 0, slash ), inner = gamePath.slice( slash + 1 );
	return IMAGE_URL_ROOT + archive + EXTRACTED_SUFFIX + "/" + dropExtension( inner );
}

/*
================
nativeImage

nativeImage( "Media/interface/frame/foo.ddj" ) is
"/assets/images/Media_extracted/interface/frame/foo.texture".
================
*/
export function nativeImage( gamePath: string ): string {
	return imageStem( gamePath ) + IMAGE_EXTENSION;
}

/*
================
nativeImageState

The state face of the same game file: nativeImageState( path, "_focus" )
inserts the state before the extension, for the _focus / _press /
_disable faces the buttons publish. An empty state is the file itself.
================
*/
export function nativeImageState( gamePath: string, state: string ): string {
	return imageStem( gamePath ) + state + IMAGE_EXTENSION;
}

/*
================
nativeImagePrefix

The published URL prefix of a family of parts (a frame stem ending in
"_", a bar stem): the caller appends each part through nativeImageFile.
================
*/
export function nativeImagePrefix( gamePrefix: string ): string {
	const slash = gamePrefix.indexOf( "/" );
	return IMAGE_URL_ROOT + gamePrefix.slice( 0, slash ) + EXTRACTED_SUFFIX + "/" + gamePrefix.slice( slash + 1 );
}

/*
================
nativeImageFile

A published URL stem (a part prefix plus its part name) as the file the
build publishes.
================
*/
export function nativeImageFile( urlStem: string ): string {
	return urlStem + IMAGE_EXTENSION;
}

/*
================
imageUrlStem

A published image URL without its extension, whichever form it has.
================
*/
export function imageUrlStem( url: string ): string {
	return dropExtension( url );
}

/*
================
imageFace

The state face (_focus, _press, _disable, or "") of a published image
URL. The URL keeps its own extension, so a path the build published
(a catalogue's publicPath) and one spelled here both work.
================
*/
export function imageFace( url: string, state: string ): string {
	const extension = knownExtension( url );
	return dropExtension( url ) + state + (extension ? url.slice( -extension.length ) : IMAGE_EXTENSION);
}

/*
================
archiveImageRoot

The published root of one archive's images ("Media" ->
"/assets/images/Media_extracted/").
================
*/
export function archiveImageRoot( archive: string ): string {
	return IMAGE_URL_ROOT + archive + EXTRACTED_SUFFIX + "/";
}

/*
================
nativeImageName

An archive image's name inside its folder as published (an effect's
"x.ddj" texture key -> "x.texture").
================
*/
export function nativeImageName( gameName: string ): string {
	return gameName.replace( /\.ddj$/i, IMAGE_EXTENSION );
}

/*
================
isNativeImageUrl

Whether url names a published archive image (a catalogue row's check).
================
*/
export function isNativeImageUrl( url: string ): boolean {
	return url.startsWith( IMAGE_URL_ROOT ) && url.endsWith( IMAGE_EXTENSION );
}

/*
================
pngImage

The PNG URL of a game path the build publishes as PNG: boot art
(bootAssetUrls) and port-only art. Every other archive image is a
native container (nativeImage).
================
*/
export function pngImage( gamePath: string ): string {
	return imageStem( gamePath ) + PNG_IMAGE_EXTENSION;
}
