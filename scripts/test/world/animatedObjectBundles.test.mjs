/*
===========================================================================

animatedObjectBundles.test.mjs - the animated-objects step finds every area bundle

buildWorldAnimatedObjects lists each world area's region bundles to learn
which animated objects the area places. The bundles are published as
.json.gz alone (#5065); a listing that only took .json found none, so the
step wrote no manifest or GLB and the claim audit failed the build.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listAreaRegionBundles } from "../../build/world/buildWorldAnimatedObjects.mjs";

test("area bundles are listed by their .json name in either published form, once each", async ( t ) => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-animated-bundles-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const area = path.join( root, "constantinople" );
	await mkdir( area, { recursive: true } );
	await mkdir( path.join( root, "animated-objects" ), { recursive: true } );
	await writeFile( path.join( area, "region-694e.json.gz" ), "" );
	await writeFile( path.join( area, "region-694f.json" ), "" );
	await writeFile( path.join( area, "region-694f.json.gz" ), "" );
	await writeFile( path.join( area, "world-regions-694e.json" ), "" );
	const listed = listAreaRegionBundles( root );
	assert.deepEqual( [ ...listed.keys() ], [ "constantinople" ] );
	assert.deepEqual( listed.get( "constantinople" ).map( file => path.basename( file ) ).sort(), [
		"region-694e.json",
		"region-694f.json"
	] );
});
