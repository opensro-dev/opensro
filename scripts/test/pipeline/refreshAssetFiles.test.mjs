/*
===========================================================================

refreshAssetFiles.test.mjs - the focused file repack names and places

assets:refresh:files (scripts/build/assetCommands.mjs files) repacks a few
published files without the full repack. These pin what it accepts, where
a new file goes, and that a JSON is named by either spelling - the raw
file the packs derive its member from, or the member itself.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newFileGroup, publicFiles } from "../../build/assetCommands.mjs";
import { ownerGroups } from "../../build/shared/ownedPackRefresh.mjs";

/*
================
publicTree

A temporary public root holding the named files. Returns its path.
================
*/
async function publicTree( t, files ) {
	const root = await mkdtemp( path.join( tmpdir(), "refresh-files-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	for ( const [file, bytes] of Object.entries( files ) ) {
		const target = path.join( root, file );
		await mkdir( path.dirname( target ), { recursive: true } );
		await writeFile( target, bytes );
	}
	return root;
}

test("named files resolve to their loose sources", async ( t ) => {
	const root = await publicTree( t, {
		"assets/data/teleportData.json": "{}",
		"assets/data/teleportData.json.gz": "x",
		"assets/images/a.png": "png"
	} );
	const members = new Set( [ "/assets/data/teleportdata.json.gz", "/assets/images/a.png" ] );
	// A leading slash is optional; a JSON named by its member spelling
	// resolves to the raw file the packs derive the member from.
	assert.deepEqual( await publicFiles( [ "assets/data/teleportData.json", "/assets/images/a.png" ], members, root ), [
		"/assets/data/teleportData.json",
		"/assets/images/a.png"
	] );
	assert.deepEqual( await publicFiles( [ "/assets/data/teleportData.json.gz" ], members, root ), [
		"/assets/data/teleportData.json"
	] );
});

test("a name outside the packs' reach is refused", async ( t ) => {
	const root = await publicTree( t, { "assets/packs/manifest.json": "{}" } );
	await assert.rejects( publicFiles( [], new Set(), root ), /at least one/ );
	await assert.rejects( publicFiles( [ "data/x.json" ], new Set(), root ), /\/assets/ );
	await assert.rejects( publicFiles( [ "assets/packs/manifest.json" ], new Set(), root ), /pack tail/ );
	await assert.rejects( publicFiles( [ "assets/data/absent.json" ], new Set(), root ), /not written/ );
});

test("a new image takes its image group, a new model its dedicated group or game-models; others no owner", () => {
	assert.equal( newFileGroup( "/assets/images/Media_extracted/interface/quickparty/qpt_face.png" ), "game-images" );
	assert.equal( newFileGroup( "/assets/npc/quest/ins_quest_teleport.glb" ), "game-models" );
	const dedicated = new Map( [ [ "/assets/npc/cos/p_fox.glb", "mission-cos-models" ] ] );
	assert.equal( newFileGroup( "/assets/npc/cos/P_Fox.glb", dedicated ), "mission-cos-models" );
	assert.equal( newFileGroup( "/assets/npc/cos/p_fox.vat.bin" ), "game-models" );
	assert.equal( newFileGroup( "/assets/data/new.json" ), undefined );
});

test("a JSON the packs hold compressed is found by its source's name", () => {
	const owners = ownerGroups( [
		{ path: "/assets/data/teleportData.json.gz", group: "game-data" },
		{ path: "/assets/images/a.png", group: "game-images" }
	] );
	assert.equal( owners.get( "/assets/data/teleportdata.json" ), "game-data" );
	assert.equal( owners.get( "/assets/data/teleportdata.json.gz" ), "game-data" );
	assert.equal( owners.get( "/assets/images/a.png" ), "game-images" );
});
