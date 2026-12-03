/*
===========================================================================

native-image-path.test.mjs - the archive image URL owner's spellings

The call-site migration onto this owner (#5302 part 1) is free of
behaviour change only if these spellings stay byte-identical to the
literals the call sites used to build by hand.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { nativeImage, nativeImageState } = await import(
	"../../src/engine/foundation/assets/native-image-path.ts"
);

test("an archive image is its archive's extracted tree with a .png", () => {
	assert.equal(
		nativeImage( "Media/interface/frame/foo.ddj" ),
		"/assets/images/Media_extracted/interface/frame/foo.texture"
	);
	assert.equal(
		nativeImage( "Map/weather/weather_01.dds" ),
		"/assets/images/Map_extracted/weather/weather_01.texture"
	);
});

test("the caller's spelling survives: case and extension-less stems", () => {
	assert.equal(
		nativeImage( "Media/interface/ifcommon/com_Tab" ),
		"/assets/images/Media_extracted/interface/ifcommon/com_Tab.texture"
	);
	assert.equal(
		nativeImage( "Media/interface/v1.696/foo.ddj" ),
		"/assets/images/Media_extracted/interface/v1.696/foo.texture"
	);
});

test("a state face inserts before the extension", () => {
	const base = "Media/interface/ifcommon/com_button.ddj";
	assert.equal( nativeImageState( base, "" ), nativeImage( base ) );
	assert.equal(
		nativeImageState( base, "_focus" ),
		"/assets/images/Media_extracted/interface/ifcommon/com_button_focus.texture"
	);
	assert.equal(
		nativeImageState( base, "_disable" ),
		"/assets/images/Media_extracted/interface/ifcommon/com_button_disable.texture"
	);
});
