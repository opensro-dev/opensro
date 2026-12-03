/*
===========================================================================

laterArenaMapStep.test.mjs - the build's later-client regional map step

The Battle Arena's M window pages (#3910) and the Forgotten World's native
ones (rows 13-15) come from the pinned VSRO archive like the dungeon pages.
These tests pin the step's plan and the public paths one catalogue
publishes, without the archive.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { laterArenaMapImportPlan, laterArenaMapPublicPaths } from "../../build/resourceBuild.mjs";

test("the regional map step skips in one line without an archive and runs its importer with one", () => {
	const skipped = laterArenaMapImportPlan( {}, true, "" );
	assert.equal( skipped.run, false );
	assert.match( skipped.line, /^Later regional maps: skipped \(SRO_VSRO_ROOT is not set/ );
	const plan = laterArenaMapImportPlan( { SRO_VSRO_ROOT: "D:/later-client" }, true, "" );
	assert.deepEqual( plan.args, [ "scripts/vsro/import_vsro_arena_maps.py", "--vsro-root", "D:/later-client" ] );
});

test("one catalogue publishes itself, each page's picture and each sign's, once each", () => {
	const page = [ "6", "1", "x", "interface\\worldmap\\map\\map_war_star.ddj" ];
	const sign = [ "97001", "2", "interface\\worldmap\\map\\map_war_icon_revival.ddj" ];
	const root = "/assets/images/Media_extracted/interface/worldmap/map/";
	assert.deepEqual( laterArenaMapPublicPaths( { rows: [ page ], signs: [ sign, sign ] } ), [
		"/assets/data/later-arena-map.json",
		root + "map_war_star.texture",
		root + "map_war_icon_revival.texture"
	] );
	// A cell that is not a world map picture publishes nothing.
	assert.deepEqual( laterArenaMapPublicPaths( { rows: [ [ "6", "1", "x", "../evil.ddj" ] ] } ), [
		"/assets/data/later-arena-map.json"
	] );
});

test("a Forgotten World catalogue claims its own pages and the dungeon folder's sign", () => {
	const page = [ "15", "1", "togui", "interface\\worldmap\\map\\map_togui.ddj" ];
	// A label's cell 2 is its text code, not a picture.
	const label = [ "27000", "1", "SN_ZONE_32737_1" ];
	const sign = [ "99100", "2", "interface\\worldmap\\dungeon\\map_world_iconwf.ddj" ];
	assert.deepEqual(
		laterArenaMapPublicPaths(
			{ rows: [ page ], signs: [ label, sign ] },
			"/assets/data/later-forgotten-world-map.json"
		),
		[
			"/assets/data/later-forgotten-world-map.json",
			"/assets/images/Media_extracted/interface/worldmap/map/map_togui.texture",
			"/assets/images/Media_extracted/interface/worldmap/dungeon/map_world_iconwf.texture"
		]
	);
});
