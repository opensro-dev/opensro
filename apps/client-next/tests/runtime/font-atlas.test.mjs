/*
===========================================================================

font-atlas.test.mjs - the renderer gate's decision on synthetic atlases

The published atlas is host-built, so the decision is exercised here on
parsed descriptors: GDI layout runs the native-layout tests, a FreeType
atlas skips them naming the renderer (and fails when native evidence is
required), and an atlas recorded before the field existed follows the
producer's own host rule.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeFontLayoutSkipReason } from "../helpers/font-atlas.mjs";

/*
================
a GDI atlas runs the native-layout tests
================
*/
test( "a GDI atlas runs the native-layout tests", () => {
	assert.equal( nativeFontLayoutSkipReason( { renderer: "gdi" } ), false );
} );

/*
================
a FreeType atlas skips, naming the renderer
================
*/
test( "a FreeType atlas skips, naming the renderer", () => {
	const reason = nativeFontLayoutSkipReason( { renderer: "freetype" }, {} );
	if ( typeof reason !== "string" ) throw new Error( "expected a skip reason" );
	assert.match( reason, /freetype/ );
} );

/*
================
a FreeType atlas fails when native evidence is required
================
*/
test( "a FreeType atlas fails when native evidence is required", () => {
	assert.throws(
		() => nativeFontLayoutSkipReason( { renderer: "freetype" }, { SRO_REQUIRE_GAME_DATA: "1" } ),
		/freetype/
	);
} );

/*
================
an unrecorded atlas follows the producer's host rule
================
*/
test( "an unrecorded atlas follows the producer's host rule", () => {
	const reason = nativeFontLayoutSkipReason( {}, {} );
	if ( process.platform === "win32" ) {
		assert.equal( reason, false );
	} else {
		if ( typeof reason !== "string" ) throw new Error( "expected a skip reason" );
		assert.match( reason, /freetype/ );
	}
} );
