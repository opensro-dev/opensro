/*
===========================================================================

title-v1696.test.mjs - optional later login layout admission

Exercises the production title renderer with published metadata.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readPublishedAssetBytesSync } from "../../../../scripts/lib/publishedAsset.mjs";
const { createTitleUi } = await import( "../../src/engine/runtime/ui/title/title.ts" );
const LATER_LOGIN = "/assets/images/v1696/interface/outer/login_window_2016_id.texture";
const LOCATED_ART = "/assets/images/v1696/interface/outer/login_window_eu_located_bar.texture";
const LATER_INFO = "/assets/images/v1696/interface/outer/info_europe.texture";
const RETAIL_INFO = "/assets/images/Media_extracted/interface/outer/info_europe.texture";
const FAILED_PATH = "/assets/data/res-ui-v1696/niflobbycharinfo.json";

/*
================
titleFixture
================
*/
function titleFixture( enabled, requested, failedPath = "" ) {
	let serial = 0;
	const jobs = new Map();
	return createTitleUi(
		{
			available: () => 16,
			request: url => {
				const path = new URL( url ).pathname;
				requested.push( path );
				if ( path === failedPath ) {
					jobs.set( ++serial, null );
					return serial;
				}
				const bytes = readPublishedAssetBytesSync( path );
				jobs.set( ++serial, bytes.buffer.slice( bytes.byteOffset, bytes.byteOffset + bytes.byteLength ) );
				return serial;
			},
			take: id => {
				if ( !jobs.has( id ) ) return null;
				const buffer = jobs.get( id );
				jobs.delete( id );
				return buffer ? { kind: "bytes", id, buffer } : { kind: "error", id, error: "unavailable" };
			},
			cancel: id => jobs.delete( id )
		},
		"https://fixture.invalid",
		() => enabled
	);
}
/*
================
renderLogin
================
*/
function renderLogin( title ) {
	return title.render(
		/** @type {any} */ ({ phase: "login", generation: 1, elapsed: 10, alpha: 1, logoAlpha: 0, error: null }),
		1600,
		1200,
		"",
		"",
		[],
		"",
		false,
		false,
		{ hover: null, pressed: null, focus: null, now: 1000, draft: "", offset: 0, message: "" }
	);
}

test("login uses the selected layout and admits no later files when disabled", () => {
	for ( const enabled of [ false, true ] ) {
		const requested = [], title = titleFixture( enabled, requested );
		try {
			renderLogin( title );
			const frame = renderLogin( title );
			const parts = frame.quads.filter( quad =>
				quad.texture.includes( enabled ? "login_window_2016_id" : "login_window_europe" )
			);
			const box = parts[0];
			assert.ok( box );
			// The later box leaves out its unused third input row (28 rows).
			assert.deepEqual(
				[ box.rect[2], parts.reduce( ( sum, part ) => sum + part.rect[3], 0 ) ],
				enabled ? [ 380, 162 ] : [ 288, 140 ]
			);
			assert.equal( parts.length, enabled ? 2 : 1 );
			if ( enabled ) {
				assert.equal( parts[1].rect[1], box.rect[1] + box.rect[3] );
				assert.equal( box.texture, LATER_LOGIN );
				assert.equal( frame.paths.includes( LOCATED_ART ), false );
				const ok = frame.controls.find( control => control.id === "login" );
				assert.ok( ok );
				assert.ok( parts[1].rect[1] + parts[1].rect[3] <= ok.rect[1] );
			} else {
				assert.equal( requested.some( path => /layouts-v1696|res-ui-v1696|v1696-text/.test( path ) ), false );
				assert.equal( frame.paths.some( path => path.startsWith( "/assets/images/v1696/" ) ), false );
			}
		} finally {
			title.dispose();
		}
	}
});

/*
================
renderDock
================
*/
function renderDock( title ) {
	const character = /** @type {any} */ ({
		id: 1,
		name: "Fixture",
		level: 20,
		skillPoints: 25,
		experiencePercent: 12,
		maxHp: 100,
		maxMp: 100,
		deletePending: false
	});
	return title.render(
		/** @type {any} */ ({
			phase: "dock",
			generation: 1,
			elapsed: 10,
			alpha: 1,
			logoAlpha: 0,
			error: null,
			dialog: null
		}),
		1600,
		1200,
		"",
		"",
		[],
		"",
		false,
		false,
		{ hover: null, pressed: null, focus: null, now: 1000, draft: "", offset: 0, message: "" },
		[ character ],
		character.name
	);
}

test("character info uses the selected panel art", () => {
	for ( const enabled of [ false, true ] ) {
		const title = titleFixture( enabled, [] );
		try {
			renderDock( title );
			const frame = renderDock( title );
			assert.ok( frame.quads.some( quad => quad.texture === (enabled ? LATER_INFO : RETAIL_INFO) ) );
			assert.equal( frame.quads.some( quad => quad.texture === (enabled ? RETAIL_INFO : LATER_INFO) ), false );
			if ( enabled ) {
				// The panel leaves out the location box (46 rows) it has no data for.
				const panel = frame.quads.filter( quad => quad.texture === LATER_INFO );
				assert.deepEqual( panel.map( quad => quad.rect ), [
					[ 1600 - 43 - 283, 172 + 41, 283, 104 ],
					[ 1600 - 43 - 283, 172 + 41 + 104, 283, 20 ]
				] );
			}
		} finally {
			title.dispose();
		}
	}
});

test("a failed later resource leaves the retail login available", () => {
	const requested = [], title = titleFixture( true, requested, FAILED_PATH );
	try {
		renderLogin( title );
		const frame = renderLogin( title );
		assert.ok( requested.includes( FAILED_PATH ) );
		assert.equal( frame.error, null );
		assert.ok( frame.quads.some( quad => quad.texture.includes( "login_window_europe" ) ) );
		assert.equal( frame.quads.some( quad => quad.texture === LATER_LOGIN ), false );
	} finally {
		title.dispose();
	}
});
