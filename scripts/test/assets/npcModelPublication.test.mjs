/*
===========================================================================

npcModelPublication.test.mjs - the NPC catalogue names only published files

Every model and material variant the NPC catalogue names, and the few
files the client requests by literal path, must be served by exactly one
row of the pack index: a member, or an alias of a member (two soldiers
with one model share its bytes, assetPackAliases.mjs).

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveIndexRows } from "../../build/assetPackAliases.mjs";
import { readPackManifestSync, readPublishedAssetJson } from "../../lib/publishedAsset.mjs";
import { npcManifestModels } from "../../build/shared/npcManifest.mjs";

/*
================
servingRows

The member rows that serve each path of an index, by lower-case path:
one per asset row at the path and one per alias row at it, so a path
served twice (two owners) shows as two.
================
*/
function servingRows( index ) {
	const members = resolveIndexRows( index );
	const rows = new Map();
	const serve = ( publicPath, member ) => {
		const key = publicPath.toLowerCase();
		rows.set( key, [ ...(rows.get( key ) ?? []), member ] );
	};
	for ( const asset of index.assets ) serve( asset.path, asset );
	for ( const alias of index.aliases ?? [] ) serve( alias.path, members.get( alias.of.toLowerCase() ) );
	return rows;
}

test("every NPC model and authored material variant has exactly one published pack owner", async () => {
	const catalog = await readPublishedAssetJson( "/assets/npc/manifest.json" );
	const index = readPackManifestSync();
	const owners = servingRows( index );
	const packs = new Set( index.groups.flatMap( group => group.packs.map( pack => pack.path ) ) );
	const failures = [];
	for ( const [model, row] of Object.entries( npcManifestModels( catalog ) ) ) {
		if ( row.error ) continue;
		for ( const file of [ row.glb, ...Object.values( row.materialVariants ?? {} ) ] ) {
			const entries = owners.get( file?.toLowerCase() ) ?? [];
			if ( entries.length !== 1 || !packs.has( entries[0]?.packPath ) ) {
				failures.push( { model, file, owners: entries.length } );
			}
		}
	}
	assert.deepEqual( failures, [], "NPC catalogue references must be published before world admission" );
});

test("quick status fills and the directly requested alarm sound are published", async () => {
	const served = servingRows( readPackManifestSync() );
	for (
		const file of [
			"/assets/images/Media_extracted/interface/ifcommon/quick_hp.png",
			"/assets/images/Media_extracted/interface/ifcommon/quick_mp.png",
			"/assets/audio/sfx/prim/snd/ui/alarm_sound.wav"
		]
	) {
		assert.equal( (served.get( file.toLowerCase() ) ?? []).length, 1, file );
	}
});
