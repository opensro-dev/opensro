/*
===========================================================================

font-atlas.mjs - the font atlas renderer gate for native-layout tests

The atlas producer (scripts/build/native_ui_font_atlas.py) draws the UI
font with Win32 GDI on Windows, as the v1.150 renderer did, and with
FreeType elsewhere. Tests whose expected values were recorded against
native GDI layout (golden scenes, recorded native wrapping and fitting)
legitimately measure a few strings differently on a FreeType atlas:
those tests skip there, naming the renderer, and fail instead when
SRO_REQUIRE_GAME_DATA=1 demands the native evidence. Measurement that
only compares the atlas against itself is renderer-agnostic and never
consults this gate.

===========================================================================
*/
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const ATLAS_PATH = "/assets/fonts/native-ui-font-atlas.json";

let cachedSkip;

/*
================
nativeFontLayoutSkipReason

The skip decision for one parsed atlas: false when the atlas carries
native (GDI) layout, otherwise the reason. An atlas built before the
producer recorded its renderer falls back to the host rule the producer
itself follows: GDI exists only on Windows.
================
*/
export function nativeFontLayoutSkipReason( atlas, env = process.env ) {
	const renderer = atlas?.renderer ?? ( process.platform === "win32" ? "gdi" : "freetype" );
	if ( renderer !== "freetype" ) {
		return false;
	}
	if ( env.SRO_REQUIRE_GAME_DATA === "1" ) {
		throw new Error(
			"native font layout tests require a GDI-drawn font atlas under SRO_REQUIRE_GAME_DATA=1, " +
			"but the published atlas was drawn by freetype"
		);
	}
	return "native font layout: the font atlas was drawn by freetype, not the native gdi renderer";
}

/*
================
nativeFontLayoutSkip

The published atlas's decision, read once per process. A missing atlas
is not this gate's failure: the fixtures that read it report that.
================
*/
export function nativeFontLayoutSkip() {
	if ( cachedSkip === undefined ) {
		let atlas = null;
		try {
			atlas = readPublishedAssetJsonSync( ATLAS_PATH );
		} catch {
			atlas = null;
		}
		cachedSkip = atlas ? nativeFontLayoutSkipReason( atlas ) : false;
	}
	return cachedSkip;
}
