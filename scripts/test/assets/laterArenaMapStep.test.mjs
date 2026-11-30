/*
===========================================================================

laterArenaMapStep.test.mjs - the build's later-client arena map step

The Battle Arena's M window pages (#3910) come from the pinned VSRO
archive like the dungeon pages. These tests pin the step's plan and the
public paths one catalogue publishes, without the archive.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { laterArenaMapImportPlan, laterArenaMapPublicPaths } from "../../build/resourceBuild.mjs";

test("the arena step skips in one line without an archive and runs its importer with one", () => {
	const skipped = laterArenaMapImportPlan( {}, true, "" );
	assert.equal( skipped.run, false );
	assert.match( skipped.line, /^Later arena maps: skipped \(SRO_VSRO_ROOT is not set/ );
	const plan = laterArenaMapImportPlan( { SRO_VSRO_ROOT: "D:/later-client" }, true, "" );
	assert.deepEqual( plan.args, [ "scripts/import_vsro_arena_maps.py", "--vsro-root", "D:/later-client" ] );
});

test("one catalogue publishes itself, each page's picture and each sign's, once each", () => {
	const page = [ "6", "1", "x", "interface\\worldmap\\map\\map_war_star.ddj" ];
	const sign = [ "97001", "2", "interface\\worldmap\\map\\map_war_icon_revival.ddj" ];
	const root = "/assets/images/Media_extracted/interface/worldmap/map/";
	assert.deepEqual( laterArenaMapPublicPaths( { rows: [ page ], signs: [ sign, sign ] } ), [
		"/assets/data/later-arena-map.json",
		root + "map_war_star.png",
		root + "map_war_icon_revival.png"
	] );
	// A cell that is not a world map picture publishes nothing.
	assert.deepEqual( laterArenaMapPublicPaths( { rows: [ [ "6", "1", "x", "../evil.ddj" ] ] } ), [
		"/assets/data/later-arena-map.json"
	] );
});
