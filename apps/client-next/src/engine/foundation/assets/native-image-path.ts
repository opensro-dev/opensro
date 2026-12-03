/*
===========================================================================

native-image-path.ts - the one owner of archive image URLs

Every image the client requests out of a game archive (a texture in
Media.pk2, a weather texture in Map.pk2, ...) is spelled here: the
caller names the game file and this module alone knows the published
URL root and extension. Today the build publishes each archive image as
/assets/images/<Archive>_extracted/<inner>.png; the later .texture flip
(#5302) changes only this file. Images the build draws itself (cursors,
crests, portraits, stitched dungeon pages, world-map masks) are not
archive images and stay with their owners.

===========================================================================
*/

// The URL root every published archive image hangs under (the build's
// public image tree).
const IMAGE_URL_ROOT = "/assets/images/";
// The suffix the publisher appends to an archive's name for its image
// tree (Media -> Media_extracted), from the extracted layout the build
// publishes.
const EXTRACTED_SUFFIX = "_extracted";
// The extension an archive image is served under today. The .texture
// flip (#5302, later part) changes only this constant.
const IMAGE_EXTENSION = ".png";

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
	return IMAGE_URL_ROOT + archive + EXTRACTED_SUFFIX + "/" + inner.replace( /\.[^/.]+$/, "" );
}

/*
================
nativeImage

nativeImage( "Media/interface/frame/foo.ddj" ) is
"/assets/images/Media_extracted/interface/frame/foo.png".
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
