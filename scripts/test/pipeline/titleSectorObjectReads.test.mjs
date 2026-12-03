/*
===========================================================================

titleSectorObjectReads.test.mjs - an object's resource is read where it lies

The object resource builder names each object by its data-relative path
(res/...) and reads it through the build's game tree as Data/res/....
Lane E (#5296) once passed the game path back into the data-path helpers,
which prefixed Data/ again: every object read as missing and the full
build's outdoor object index came out empty. A file that exists is never
reported missing; one that is not a BSR is reported as unsupported.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildTitleSectorObjectResources } from "../../build/world/objects/buildTitleSectorObjectResources.mjs";
import { useGameFiles } from "./gameFilesFixture.mjs";

// An object's data-relative resource path, as object.ifo names it.
const OBJECT_SOURCE = "res/bldg/test/house.bsr";

/*
================
resourcesFor

The builder's answer for one object definition, without publishing.
================
*/
function resourcesFor( sourcePath ) {
	return buildTitleSectorObjectResources( {
		area: "test",
		objectDefinitions: [ { objectId: 1, flags: 0, sourcePath } ],
		placements: [],
		publishTextures: false
	} );
}

test("an object file in the game tree is read, not reported missing", async t => {
	useGameFiles( t, { [`Data/${OBJECT_SOURCE}`]: "not a resource" } );
	const resources = await resourcesFor( OBJECT_SOURCE );
	assert.deepEqual( resources.missing, [ { type: "unsupported-object-resource", sourcePath: OBJECT_SOURCE } ] );
});

test("an object file the game tree lacks is reported missing", async t => {
	useGameFiles( t, {} );
	const resources = await resourcesFor( OBJECT_SOURCE );
	assert.deepEqual( resources.missing, [ { type: "bsr", sourcePath: OBJECT_SOURCE } ] );
});
