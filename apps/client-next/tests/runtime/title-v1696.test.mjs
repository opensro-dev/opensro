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
		{
			w: 1600,
			h: 1200,
			account: "",
			password: "",
			servers: [],
			selected: "",
			pending: false,
			serverList: false,
			input: { hover: null, pressed: null, focus: null, now: 1000, draft: "", offset: 0, message: "" }
		}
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
			assert.equal( parts.length, enabled ? 4 : 1 );
			if ( enabled ) {
				for ( let i = 1; i < parts.length; i++ ) {
					assert.equal( parts[i].rect[1], parts[i - 1].rect[1] + parts[i - 1].rect[3] );
				}
				// The ID row draws the PW row's art (one 28-row pitch lower in the
				// 190-row image), so both boxes are one width.
				assert.deepEqual( parts[1].uv.map( v => Math.round( v * 190 ) ), [ 0, 56, 190, 28 ] );
				const account = frame.controls.find( control => control.id === "account" ),
					password = frame.controls.find( control => control.id === "password" );
				assert.ok( account && password );
				assert.equal( account.rect[2], password.rect[2] );
				assert.equal( box.texture, LATER_LOGIN );
				assert.equal( frame.paths.includes( LOCATED_ART ), false );
				const ok = frame.controls.find( control => control.id === "login" );
				assert.ok( ok );
				const last = parts.at( -1 );
				assert.ok( last.rect[1] + last.rect[3] <= ok.rect[1] );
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
		statPoints: 3,
		regionId: 25000,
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
		{
			w: 1600,
			h: 1200,
			account: "",
			password: "",
			servers: [],
			selected: "",
			pending: false,
			serverList: false,
			input: { hover: null, pressed: null, focus: null, now: 1000, draft: "", offset: 0, message: "" },
			roster: [ character ],
			selectedCharacter: character.name
		}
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
				// The whole panel, 38 pixels from the left and 4 under the band,
				// as the original draws it (org_ss/char_select.png).
				const panel = frame.quads.filter( quad => quad.texture === LATER_INFO );
				assert.deepEqual( panel.map( quad => quad.rect ), [ [ 38, 172 + 4, 283, 170 ] ] );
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

test("the later lobby panel fills ST, SP and the town", async () => {
	const { drawLaterCharacterInfo } = await import( "../../src/engine/runtime/ui/title/later-title.ts" );
	const control = ( key, rect, textKey = "", flags = 0x10000 ) => ({ key, rect, texture: "", textKey, flags });
	const shown = [];
	drawLaterCharacterInfo(
		{
			image() {},
			text: ( value, rect, _alpha, hAlign ) => shown.push( [ value, rect, hAlign ] ),
			data: { text: { UIO_CHARINFO_STT_SP: "ST", UIIT_STT_LOGIN_CHARACTER_STATE_1: "SP" } },
			later: /** @type {any} */ ({
				charInfo: {
					root: "311",
					controls: [
						control( "311", [ 208, 110, 283, 170 ], "", 0x10100 ),
						control( "1", [ 237, 136, 225, 14 ], "", 0x10100 ),
						control( "4", [ 369, 166, 44, 14 ], "UIO_CHARINFO_STT_SP" ),
						control( "5", [ 416, 166, 50, 14 ] ),
						control( "8", [ 369, 190, 44, 14 ], "UIIT_STT_LOGIN_CHARACTER_STATE_1" ),
						control( "9", [ 416, 190, 50, 14 ] ),
						control( "10", [ 233, 227, 234, 24 ], "", 0x10100 )
					]
				},
				images: { root: "", shared: new Set() },
				zones: { "25000": "Jangan" }
			}),
			top: 100
		},
		/** @type {any} */ ({ name: "Fixture", level: 1, statPoints: 3, skillPoints: 7, regionId: 25000 })
	);
	assert.deepEqual( shown, [
		[ "Fixture", [ 38 + 29, 104 + 26, 225, 14 ], 1 ],
		[ "ST", [ 38 + 161, 104 + 56, 44, 14 ], 0 ],
		[ "3", [ 38 + 208, 104 + 56, 50, 14 ], 0 ],
		[ "SP", [ 38 + 161, 104 + 80, 44, 14 ], 0 ],
		[ "7", [ 38 + 208, 104 + 80, 50, 14 ], 0 ],
		[ "Jangan", [ 38 + 25, 104 + 117, 234, 24 ], 1 ]
	] );
});
