/*
===========================================================================

objectTextureRecord.test.mjs - a published texture names no build location

Two builds of the same sources into differently named generated roots must
publish the same bytes, so a texture's image source is named relative to
the tree that holds it: the licensed game tree for a block source, the
archive image's published name ("Data_extracted/<path>.texture") for an
image the archives hold. A material whose texture source is absent names
no texture at all.

===========================================================================
*/
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
	compoundNavMeshPath,
	materialTexturePublicPath,
	objectTextureRecord,
	objectTextureSource
} from "../../build/world/objects/buildTitleSectorObjectResources.mjs";
import { extractedRoot } from "../../build/world/paths.mjs";

const textureSourcePath = "prim/mtrl/particle/pokpo1.ddj";

/*
================
recordFor

One texture's published record. No build root enters it any more: the
record names the tree that holds the image, never a location in it.
================
*/
function recordFor( blockFormat = null ) {
	return objectTextureRecord( {
		area: "outdoor",
		textureSourcePath,
		blockFormat,
		extractedRoot
	} );
}

test("a converted image's record names no build location", () => {
	const record = recordFor();

	assert.equal( record.imageSourcePath, "Data_extracted/prim/mtrl/particle/pokpo1.texture" );
	assert.equal( record.imagePublicPath, "/assets/world/outdoor/object-textures/prim/mtrl/particle/pokpo1.texture" );
});

test("a material whose texture source is absent names no texture", () => {
	// A named path the build never writes would be re-claimed when the region
	// is reused, and the claim audit would refuse the build.
	assert.equal(
		materialTexturePublicPath( { area: "outdoor", textureSourcePath, blockFormat: null, sourceThere: false } ),
		null
	);
	assert.equal(
		materialTexturePublicPath( {
			area: "outdoor",
			textureSourcePath: null,
			blockFormat: null,
			sourceThere: false
		} ),
		null
	);
});

test("a material whose texture source is present names its published file", () => {
	assert.equal(
		materialTexturePublicPath( { area: "outdoor", textureSourcePath, blockFormat: null, sourceThere: true } ),
		"/assets/world/outdoor/object-textures/prim/mtrl/particle/pokpo1.texture"
	);
	assert.equal(
		materialTexturePublicPath( { area: "outdoor", textureSourcePath, blockFormat: "dxt1", sourceThere: true } ),
		"/assets/world/outdoor/object-textures/prim/mtrl/particle/pokpo1.texture"
	);
});

test("a material's texture is judged by the file the copy pass publishes from", () => {
	// A present .ddj whose converted PNG is missing must name no texture:
	// the copy pass reads the converted image, so its converted name is
	// the file whose presence counts (shared/clientImages.mjs).
	const options = { textureSourcePath, extractedRoot };
	assert.equal(
		objectTextureSource( { ...options, blockFormat: null } ),
		"Data_extracted/prim/mtrl/particle/pokpo1.texture"
	);
	assert.equal( path.extname( objectTextureSource( { ...options, blockFormat: "dxt5" } ) ), ".ddj" );
});

test("a block source keeps its game-relative name", () => {
	const record = recordFor( "dxt5" );

	assert.equal( record.imageSourcePath, "extracted/Data_extracted/prim/mtrl/particle/pokpo1.ddj" );
	assert.equal( record.imagePublicPath, "/assets/world/outdoor/object-textures/prim/mtrl/particle/pokpo1.texture" );
	assert.equal( record.blockFormat, "dxt5" );
});

test("a compound walks on the mesh of the branch its name names (v1.696 f8dff0)", () => {
	const branches = [
		{ sourcePath: "res/bldg/arabia/bagh_masin/bagh_masin_entry.bsr", primaryMeshPath: null },
		{
			sourcePath: "res/bldg/arabia/bagh_masin/bagh_masin_wall.bsr",
			primaryMeshPath: "prim/mesh/bldg/arabia/bagh_masin/bagh_masin_wall01.bms"
		},
		{
			sourcePath: "res/bldg/arabia/bagh_masin/bagh_masin_gate.bsr",
			primaryMeshPath: "prim/mesh/bldg/arabia/bagh_masin/bagh_masin_gate01.bms"
		}
	];
	// The name is the archive's backslash path, in any case.
	assert.equal(
		compoundNavMeshPath( { name: "res\\bldg\\Arabia\\bagh_masin\\bagh_masin_wall.bsr" }, branches ),
		"prim/mesh/bldg/arabia/bagh_masin/bagh_masin_wall01.bms",
		"the named branch, not the first with a mesh"
	);
	assert.equal(
		compoundNavMeshPath( { name: "res\\bldg\\arabia\\bagh_masin\\bagh_masin_entry.bsr" }, branches ),
		null,
		"a named branch without a mesh gives none"
	);
	// v1.150's compounds carry an empty name: no mesh, as its loader (441700) gives.
	assert.equal( compoundNavMeshPath( { name: "" }, branches ), null );
	assert.equal( compoundNavMeshPath( { name: "x_mas_boxset01" }, branches ), null );
});
