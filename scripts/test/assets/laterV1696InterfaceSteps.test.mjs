/*
===========================================================================

laterV1696InterfaceSteps.test.mjs - optional interface import plans

The archive is optional and each skipped step reports one line.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import {
	laterV1696ResLayoutsImportPlan,
	laterV1696ResLayoutPublicPaths,
	laterV1696ResinfoImportPlan,
	RESOURCE_BUILD_STEPS
} from "../../build/resourceBuild.mjs";

/*
================
Both plans skip when their configured archive is unavailable.
================
*/
test("interface plans skip missing roots and archives", () => {
	for ( const plan of [ laterV1696ResLayoutsImportPlan, laterV1696ResinfoImportPlan ] ) {
		for ( const env of [ {}, { SRO_V1696_ROOT: "" }, { SRO_V1696_ROOT: "  " } ] ) {
			assert.match( plan( env, true ).line, /SRO_V1696_ROOT is not set/ );
		}
		assert.match(
			plan( { SRO_V1696_ROOT: "/missing" }, false ).line,
			/no Media\.pk2 under SRO_V1696_ROOT \/missing/
		);
	}
});

/*
================
Both plans pass the configured paths to their importer commands.
================
*/
test("interface plans pass their roots and staging directory", () => {
	const env = { SRO_V1696_ROOT: "/client" };
	assert.deepEqual( laterV1696ResLayoutsImportPlan( env, true ).args, [
		"scripts/vsro/import_v1696_res_layouts.py",
		"--v1696-root",
		"/client"
	] );
	assert.deepEqual( laterV1696ResinfoImportPlan( env, true, "/stage" ).args, [
		"scripts/vsro/import_v1696_resinfo.py",
		"stage",
		"--v1696-root",
		"/client",
		"--out",
		"/stage"
	] );
});

/*
================
The layout index validates and names all published files.
================
*/
test("layout index names the index and published files", () => {
	assert.deepEqual( laterV1696ResLayoutPublicPaths( { layouts: [], published: [ "/a" ] } ), [
		"/assets/data/res-ui-v1696/index.json",
		"/a"
	] );
	for ( const index of [ null, {}, { layouts: [] }, { published: [] } ] ) {
		assert.throws( () => laterV1696ResLayoutPublicPaths( index ), /no usable index/ );
	}
});

/*
================
The layout step reports a missing root in one line.
================
*/
test("layout step skips with one line", async t => {
	const saved = process.env.SRO_V1696_ROOT, log = console.log, lines = [];
	t.after( () => {
		console.log = log;
		if ( saved === undefined ) delete process.env.SRO_V1696_ROOT;
		else process.env.SRO_V1696_ROOT = saved;
	} );
	delete process.env.SRO_V1696_ROOT;
	console.log = line => lines.push( line );
	assert.deepEqual( await RESOURCE_BUILD_STEPS.importLaterV1696ResLayouts(), { skipped: true } );
	assert.equal( lines.length, 1 );
});
