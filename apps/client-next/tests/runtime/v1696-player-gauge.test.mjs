/*
===========================================================================

v1696-player-gauge.test.mjs - optional job emblem and pet gauge placement

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readServedBytes, uiFixture } from "../helpers/ui-fixture.mjs";

const HUNTER = "/assets/images/v1696/interface/ifcommon/com_job_hunter_icon.texture";
const THIEF = "/assets/images/v1696/interface/ifcommon/com_job_teaf_icon.texture";
const WOLF = 6106;

for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
	for ( const on of [ false, true ] ) {
		test(`player and pet gauges at ${width}x${height}, later skin ${on}`, () => {
			// The shared built data may predate the importer's code-placed emblem list.
			const png = readServedBytes( "/assets/images/Media_extracted/interface/minimap/mm_sign_character.texture" );
			const f = uiFixture(
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				{
					[HUNTER]: png,
					[THIEF]: png
				}
			);
			try {
				f.state.width = width;
				f.state.height = height;
				f.state.gameplay.target = 1;
				Object.assign( f.state.entities[0], { activeJob: 3 } );
				/** @type {any} */ (f.state.gameplay).cosRecords = [ {
					gid: 7,
					refObjId: WOLF,
					band: 3,
					hp: 300,
					mp: 0,
					status: 0,
					dead: false,
					level: 1,
					satiety: 10000,
					name: "Fang"
				} ];
				f.ui.event(
					/** @type {any} */ ({
						kind: "experimental-preferences",
						value: {
							v1696Interface: on,
							petClickOpensWindow: true
						}
					})
				);
				let semantics = null;
				for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 1000 + i * 50 ) ?? semantics;
				assert.ok( semantics );
				assert.deepEqual( semantics.controls.find( c => c.id === "self-target" )?.rect, [ 4, 7, 212, 70 ] );
				assert.deepEqual( semantics.controls.find( c => c.id === "pet-mini-open" )?.rect, [
					57,
					on ? 67 : 62,
					154,
					40
				] );
				let quads = f.scenes.at( -1 )?.quads ?? [];
				assert.equal( quads.some( q => q.texture === HUNTER ), on );
				assert.equal( quads.some( q => q.texture === THIEF ), false );
				if ( on ) {
					assert.deepEqual( quads.find( q => q.texture === HUNTER )?.rect, [ 208, 31, 32, 32 ] );
					assert.ok( quads.some( q => q.texture.endsWith( "/pmi_select_02.texture" ) ) );
					f.state.entities = [ Object.assign( {}, f.state.entities[0], { activeJob: 2 } ) ];
					for ( let i = 0; i < 30; i++ ) f.ui.step( f.state, 5000 + i * 50 );
					quads = f.scenes.at( -1 )?.quads ?? [];
					assert.ok( quads.some( q => q.texture === THIEF ) );
					assert.ok( !quads.some( q => q.texture === HUNTER ) );
					f.state.entities = [ Object.assign( {}, f.state.entities[0], { activeJob: 1 } ) ];
					for ( let i = 0; i < 30; i++ ) f.ui.step( f.state, 7000 + i * 50 );
					quads = f.scenes.at( -1 )?.quads ?? [];
					assert.ok( quads.some( q => q.texture === HUNTER ) );
					f.state.entities = [ Object.assign( {}, f.state.entities[0], { activeJob: 4 } ) ];
					for ( let i = 0; i < 30; i++ ) f.ui.step( f.state, 9000 + i * 50 );
					quads = f.scenes.at( -1 )?.quads ?? [];
					assert.ok( !quads.some( q => q.texture === HUNTER || q.texture === THIEF ) );
					assert.ok( quads.some( q => q.texture.endsWith( "/pmi_select.texture" ) ) );
				}
			} finally {
				f.dispose();
			}
		});
	}
}

test("player and pet gauges fall back when the later pet layout is unavailable", () => {
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
		"/assets/cif/layouts-v1696/ifpetminiinfo.json": { absent: true }
	} );
	try {
		Object.assign( f.state.entities[0], { activeJob: 3 } );
		/** @type {any} */ (f.state.gameplay).cosRecords = [ {
			gid: 7,
			refObjId: WOLF,
			band: 3,
			hp: 300,
			mp: 0,
			status: 0,
			dead: false,
			level: 1,
			satiety: 10000,
			name: "Fang"
		} ];
		f.ui.event(
			/** @type {any} */ ({
				kind: "experimental-preferences",
				value: {
					v1696Interface: true,
					petClickOpensWindow: true
				}
			})
		);
		let semantics = null;
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 1000 + i * 50 ) ?? semantics;
		assert.deepEqual( semantics?.controls.find( c => c.id === "pet-mini-open" )?.rect, [ 57, 62, 154, 40 ] );
		assert.ok( !(f.scenes.at( -1 )?.quads ?? []).some( q => q.texture === HUNTER || q.texture === THIEF ) );
	} finally {
		f.dispose();
	}
});
