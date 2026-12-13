/*
===========================================================================

laterEnragedEmblemsStep.test.mjs - the build's later-client Enraged emblem step

Port-only, custom: the Enraged uniques' STR and INT name emblems.
SRO_V1696_ROOT and the archive's
presence decide whether the importer runs; the public paths are the two
scroll icons. These tests pin the plan and the skip line without
the archive.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	laterEnragedEmblemsImportPlan,
	laterEnragedEmblemsPublicPaths,
	RESOURCE_BUILD_STEPS
} from "../../build/resourceBuild.mjs";

test("no v1.696 client configured: the plan is the one skip line", () => {
	for ( const env of [ {}, { SRO_V1696_ROOT: "" }, { SRO_V1696_ROOT: "  " } ] ) {
		const plan = laterEnragedEmblemsImportPlan( env, true );
		assert.equal( plan.run, false );
		assert.match( plan.line, /^Later Enraged emblems: skipped \(SRO_V1696_ROOT is not set/ );
	}
});

test("a configured folder without the archive: the plan names it and skips", () => {
	const plan = laterEnragedEmblemsImportPlan( { SRO_V1696_ROOT: "D:/v1696" }, false );
	assert.equal( plan.run, false );
	assert.match( plan.line, /no Media\.pk2 under SRO_V1696_ROOT D:\/v1696/ );
});

test("a configured archive: the plan runs the importer against its folder", () => {
	const plan = laterEnragedEmblemsImportPlan( { SRO_V1696_ROOT: "D:/v1696" }, true );
	assert.equal( plan.run, true );
	assert.deepEqual( plan.args, [ "scripts/vsro/import_v1696_enraged_emblems.py", "--v1696-root", "D:/v1696" ] );
});

test("the public paths are the STR and INT scroll icons", () => {
	assert.deepEqual( laterEnragedEmblemsPublicPaths(), [
		"/assets/images/Media_extracted/icon/item/etc/mall_vip_scroll_str.texture",
		"/assets/images/Media_extracted/icon/item/etc/mall_vip_scroll_int.texture"
	] );
});

test("the step skips without the archive and stays one printed line", async ( t ) => {
	const empty = fs.mkdtempSync( path.join( os.tmpdir(), "sro-enraged-emblems-step-" ) );
	const saved = process.env.SRO_V1696_ROOT;
	const printed = [];
	const log = console.log;
	t.after( () => {
		console.log = log;
		if ( saved === undefined ) delete process.env.SRO_V1696_ROOT;
		else process.env.SRO_V1696_ROOT = saved;
		fs.rmSync( empty, { recursive: true, force: true } );
	} );
	console.log = ( ...args ) => printed.push( args.join( " " ) );
	process.env.SRO_V1696_ROOT = empty;
	assert.deepEqual( await RESOURCE_BUILD_STEPS.importLaterEnragedEmblems(), { skipped: true } );
	assert.equal( printed.length, 1 );
	assert.match( printed[0], /no Media\.pk2 under SRO_V1696_ROOT/ );
});
