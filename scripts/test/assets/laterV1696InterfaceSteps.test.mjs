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
import { v1696ArtPublicPath, v1696ImagePublicPath, v1696ResinfoRefs } from "../../build/laterV1696Imports.mjs";

/*
================
Both plans skip when their configured archive is unavailable.
================
*/
test("interface plans skip missing roots and archives", () => {
	for ( const plan of [ laterV1696ResLayoutsImportPlan, laterV1696ResinfoImportPlan ] ) {
		for ( const env of [ {}, { SRO_V1696_ROOT: "" }, { SRO_V1696_ROOT: "  " } ] ) {
			const result = plan( env, true );
			assert.equal( result.run, false );
			assert.match( result.line, /SRO_V1696_ROOT is not set/ );
		}
		const missing = plan( { SRO_V1696_ROOT: "/missing" }, false );
		assert.equal( missing.run, false );
		assert.match(
			missing.line,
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
	const layouts = laterV1696ResLayoutsImportPlan( env, true );
	const resinfo = laterV1696ResinfoImportPlan( env, true, "/stage" );
	assert.equal( layouts.run, true );
	assert.equal( resinfo.run, true );
	assert.deepEqual( layouts.args, [
		"scripts/vsro/import_v1696_res_layouts.py",
		"--v1696-root",
		"/client"
	] );
	assert.deepEqual( resinfo.args, [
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
Version-specific image paths retain prefixes and normalize archive paths.
================
*/
test("v1.696 image paths handle sprites and prefixes", () => {
	assert.equal(
		v1696ImagePublicPath( "Interface\\Frame\\Tile.DDJ" ),
		"/assets/images/v1696/interface/frame/tile.texture"
	);
	assert.equal(
		v1696ImagePublicPath( "Interface\\Frame\\MFrame_Wnd_" ),
		"/assets/images/v1696/interface/frame/mframe_wnd_"
	);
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
test("interface steps skip with one line each", async t => {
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
	assert.match( lines[0], /^Later v1\.696 interface layouts: skipped/ );
	lines.length = 0;
	assert.deepEqual( await RESOURCE_BUILD_STEPS.importLaterV1696Resinfo(), { skipped: true } );
	assert.equal( lines.length, 1 );
	assert.match( lines[0], /^Later v1\.696 interface resinfo: skipped/ );
});

/*
================
A twin Python found reads the v1.150 file; a shared frame prefix points
at v1.150's parts; everything else stays on the v1.696 root (#5148).
================
*/
test("resinfo art resolves twins to the v1.150 tree", () => {
	const shared = new Set( [ "interface/frame/same", "interface/frame/mframe_wnd_" ] );
	assert.equal(
		v1696ArtPublicPath( "Interface\\Frame\\Same.DDJ", shared ),
		"/assets/images/Media_extracted/interface/frame/same.texture"
	);
	assert.equal(
		v1696ArtPublicPath( "Interface\\Frame\\MFrame_Wnd_", shared ),
		"/assets/images/Media_extracted/interface/frame/mframe_wnd_"
	);
	assert.equal(
		v1696ArtPublicPath( "interface/frame/changed.ddj", shared ),
		"/assets/images/v1696/interface/frame/changed.texture"
	);
});

/*
================
The refs name every group: a frame prefix by its prefix, a button by none.
================
*/
test("resinfo refs carry each multi-file node as a group", () => {
	const staged = {
		art: new Set( [ "a.ddj" ] ),
		textKeys: new Set( [ "KEY" ] ),
		groups: new Map( [
			[ "interface/frame/mframe_wnd_", [ "interface/frame/mframe_wnd_left_up.ddj" ] ],
			[ "interface/button.ddj", [ "interface/button.ddj", "interface/button_focus.ddj" ] ]
		] )
	};
	assert.deepEqual( v1696ResinfoRefs( staged ), {
		art: [ "a.ddj" ],
		textKeys: [ "KEY" ],
		groups: [
			{ name: "interface/frame/mframe_wnd_", parts: [ "interface/frame/mframe_wnd_left_up.ddj" ] },
			{ name: null, parts: [ "interface/button.ddj", "interface/button_focus.ddj" ] }
		]
	} );
});
