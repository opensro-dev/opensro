/*
===========================================================================

laterDungeonMapStep.test.mjs - the build's later-client dungeon map step

The step's inputs are one environment variable and the archive's
presence; its outputs are the catalogue and images the M window asks
for (#2661, #2956). These tests pin the plan for each input and the
public paths one catalogue publishes, without the archive: the run
itself stays the importer's, behind its pin.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	laterDungeonMapImportPlan,
	laterDungeonMapPublicPaths,
	RESOURCE_BUILD_STEPS
} from "../../build/resourceBuild.mjs";
import { computeResourceBuildFingerprint, movedRoots } from "../../build/shared/resourceBuildFingerprint.mjs";
import { stampedVsroRoot, VSRO_ROOT_ENV } from "../../build/shared/laterClientRoot.mjs";

// The fingerprint root of the VSRO client folder (resourceBuildFingerprint.mjs sourceRoots).
const VSRO_SOURCE_ROOT = `source:${VSRO_ROOT_ENV}`;

test("no archive configured: the plan is the one skip line", () => {
	for ( const env of [ {}, { SRO_VSRO_ROOT: "" }, { SRO_VSRO_ROOT: "  " } ] ) {
		const plan = laterDungeonMapImportPlan( env, true, "" );
		assert.equal( plan.run, false );
		assert.match( plan.line, /^Later dungeon maps: skipped \(SRO_VSRO_ROOT is not set/ );
	}
});

test("a configured folder without the archive fails the build, naming it", () => {
	assert.throws(
		() => laterDungeonMapImportPlan( { SRO_VSRO_ROOT: "D:/later-client" }, false, "" ),
		/^Error: Later dungeon maps: SRO_VSRO_ROOT names the later client D:\/later-client, but it holds no Media\.pk2/
	);
});

test("the variant stamp's later client stands in for an unset SRO_VSRO_ROOT", () => {
	const plan = laterDungeonMapImportPlan( {}, true, "E:/stamped-client" );
	assert.equal( plan.run, true );
	assert.equal( plan.root, "E:/stamped-client" );
	assert.throws(
		() => laterDungeonMapImportPlan( {}, false, "E:/stamped-client" ),
		/the variant stamp names the later client/
	);
	// The shell's root wins over the stamp's.
	assert.equal(
		laterDungeonMapImportPlan( { SRO_VSRO_ROOT: "D:/later-client" }, true, "E:/stamped-client" ).root,
		"D:/later-client"
	);
});

test("a configured archive: the plan runs the importer against its folder", () => {
	const plan = laterDungeonMapImportPlan( { SRO_VSRO_ROOT: "D:/later-client" }, true );
	assert.equal( plan.run, true );
	assert.equal( plan.root, "D:/later-client" );
	assert.deepEqual( plan.args, [ "scripts/vsro/import_vsro_dungeon_maps.py", "--vsro-root", "D:/later-client" ] );
});

test("the step fails on a named folder without the archive, and skips in one line with none", async ( t ) => {
	const empty = fs.mkdtempSync( path.join( os.tmpdir(), "sro-dungeon-step-" ) );
	const saved = process.env.SRO_VSRO_ROOT;
	const printed = [];
	const log = console.log;
	t.after( () => {
		console.log = log;
		if ( saved === undefined ) delete process.env.SRO_VSRO_ROOT;
		else process.env.SRO_VSRO_ROOT = saved;
		fs.rmSync( empty, { recursive: true, force: true } );
	} );
	console.log = ( ...args ) => printed.push( args.join( " " ) );
	process.env.SRO_VSRO_ROOT = empty;
	await assert.rejects( RESOURCE_BUILD_STEPS.importLaterDungeonMaps( "" ), /holds no Media\.pk2/ );
	assert.equal( printed.length, 0 );
	delete process.env.SRO_VSRO_ROOT;
	assert.deepEqual( await RESOURCE_BUILD_STEPS.importLaterDungeonMaps( "" ), { skipped: true } );
	assert.equal( printed.length, 1 );
	assert.match( printed[0], /SRO_VSRO_ROOT is not set and no variant stamp names a later client/ );
});

test("the variant stamp names the later client the variant was built from", ( t ) => {
	const tree = fs.mkdtempSync( path.join( os.tmpdir(), "sro-variant-stamp-" ) );
	t.after( () => fs.rmSync( tree, { recursive: true, force: true } ) );
	// No stamp: a plain tree names nothing.
	assert.equal( stampedVsroRoot( tree ), "" );
	fs.mkdirSync( path.join( tree, ".state" ) );
	const stamp = path.join( tree, ".state", "variant-stamp.json" );
	const write = ( value ) => fs.writeFileSync( stamp, JSON.stringify( value ) );
	write( { format: "sro-variant-stamp", version: 1, inputs: { arguments: { vsro: " E:/later " } } } );
	assert.equal( stampedVsroRoot( tree ), "E:/later" );
	write( { format: "sro-variant-stamp", version: 1, inputs: { arguments: {} } } );
	assert.equal( stampedVsroRoot( tree ), "" );
	// Something else at the stamp's path is refused, never read as "none".
	write( { format: "other" } );
	assert.throws( () => stampedVsroRoot( tree ), /is not a variant stamp/ );
});

test("one catalogue publishes exactly its pages and its sign icon", () => {
	const catalog = {
		imageRoot: "/assets/images/Media_extracted/interface/worldmap/dungeon/",
		signIcon: "map_world_iconwf",
		maps: [ { image: "qt_a01" }, { image: "dw_b02" }, { image: "" }, {} ]
	};
	assert.deepEqual( laterDungeonMapPublicPaths( catalog ), [
		"/assets/data/later-dungeon-map.json",
		"/assets/images/Media_extracted/interface/worldmap/dungeon/qt_a01.png",
		"/assets/images/Media_extracted/interface/worldmap/dungeon/dw_b02.png",
		"/assets/images/Media_extracted/interface/worldmap/dungeon/map_world_iconwf.texture"
	] );
	assert.deepEqual( laterDungeonMapPublicPaths( null ), [ "/assets/data/later-dungeon-map.json" ] );
});

test("the archive's folder is a fingerprint root by its files, so the skip cannot hide it", async () => {
	const folder = fs.mkdtempSync( path.join( os.tmpdir(), "sro-later-client-" ) );
	const spelled = folder.split( path.sep ).join( "/" );
	const saved = process.env[VSRO_ROOT_ENV];
	const fingerprint = () =>
		computeResourceBuildFingerprint( { serverExports: async () => "k" }, {
			select: root => root.label === VSRO_SOURCE_ROOT,
			codeRoots: false
		} );
	try {
		fs.writeFileSync( path.join( folder, "Media.pk2" ), "one" );
		process.env[VSRO_ROOT_ENV] = folder;
		const before = await fingerprint();
		assert.deepEqual( before.roots.map( root => root.label ), [ VSRO_SOURCE_ROOT ] );
		// The same folder spelled another way: nothing moved.
		process.env[VSRO_ROOT_ENV] = spelled;
		assert.deepEqual( movedRoots( before, await fingerprint() ), [] );
		// An archive in it changed: the miss names it under its root.
		fs.writeFileSync( path.join( folder, "Media.pk2" ), "two, longer" );
		assert.deepEqual( movedRoots( before, await fingerprint() ), [ `${VSRO_SOURCE_ROOT}/Media.pk2` ] );
	} finally {
		if ( saved === undefined ) delete process.env[VSRO_ROOT_ENV];
		else process.env[VSRO_ROOT_ENV] = saved;
		fs.rmSync( folder, { recursive: true, force: true } );
	}
});
