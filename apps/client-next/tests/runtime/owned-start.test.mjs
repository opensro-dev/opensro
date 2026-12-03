/*
===========================================================================

owned-start.test.mjs - tests for owned-start.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CLIENT_SHA256, generatorSha256 } from "../helpers/native-oracle.mjs";

const FIXTURE = "tests/fixtures/native/native-owned-start-reference.json";
const GENERATOR = "tools/native/native-owned-start-reference.py";

const { ownedCellStart } = await import( sourceFileUrl( "src/engine/foundation/navigation/owned-start.ts" ).href );
const oracle = JSON.parse( fs.readFileSync( FIXTURE, "utf8" ) );
const mesh = { vertices: Float32Array.from( oracle.vertices.flat() ), cells: Uint16Array.of( 0, 1, 2 ) };

/*
================
retained-cell start correction matches original native prefix including outside-hit aliasing

Every case's corrected start in the retained cell equals the original's,
an outside hit's aliasing included.
================
*/
test("retained-cell start correction matches original native prefix including outside-hit aliasing", () => {
	assert.equal( oracle.binarySha256, CLIENT_SHA256 );
	assert.equal( oracle.generatorSha256, generatorSha256( GENERATOR ) );
	for ( const row of oracle.rows ) {
		assert.deepEqual( ownedCellStart( mesh, 0, ...row.point ), row.result, JSON.stringify( row ) );
	}
});
