/*
===========================================================================

v1696-minimap.test.mjs - optional minimap geometry and tracker placement

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// A marker v1.150 ships with the same bytes is a shared stem: the index sends
// it to v1.150's tree, every other later marker to the v1.696 root (#5148).
const MARKER_STEM = "interface/minimap/mm_sign_character";
const MARKER_SHARED = readPublishedAssetJsonSync( "/assets/data/res-ui-v1696/index.json" ).shared?.includes(
	MARKER_STEM
);

for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
	for ( const on of [ false, true ] ) {
		test(`minimap at ${width}x${height}, later skin ${on}`, () => {
			const f = uiFixture();
			try {
				f.state.width = width;
				f.state.height = height;
				/** @type {any} */ (f.state.gameplay).quests = [ {
					refId: 1,
					u08: 0x10,
					u09: 0,
					targetIds: [],
					contents: []
				} ];
				f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
				let semantics = null;
				for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 1000 + i * 50 ) ?? semantics;
				// A newly accepted quest is tracked automatically. Clicking
				// its row again would remove it before the layout check.
				// The headed tracker starts hidden: the quest list's switch shows it.
				f.ui.event( { kind: "activate", id: "quest-tracker-shown" } );
				for ( let i = 0; i < 20; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
				assert.ok( semantics );
				assert.ok( semantics.hudCorner );
				const x = width - 129, offset = on ? -3 : 0;
				assert.deepEqual( semantics.hudCorner, [ x, 0, 140, on ? 180 : 184 ] );
				const buttons = /** @type {Array<[string, number, number, number]>} */ ([
					[ "minimap-in", 107, 136, 20 ],
					[ "minimap-out", 90, 152, 20 ],
					[ "toggle-window:Map", 99, 47, 24 ]
				]);
				for ( const [id, dx, dy, size] of buttons ) {
					const control = semantics.controls.find( c => c.id === id );
					assert.ok( control, id );
					assert.deepEqual( control.rect, [ x + dx, dy + offset, size, size ] );
				}
				const tracker = semantics.controls.find( c => c.id === "quest-tracker-fold:1" );
				assert.ok( tracker, "tracked quest is shown" );
				assert.ok( tracker.rect[1] >= semantics.hudCorner[1] + semantics.hudCorner[3] );
				const quads = f.scenes.at( -1 )?.quads ?? [];
				const marker = quads.find( q => q.texture.endsWith( "/minimap/mm_sign_character.texture" ) );
				assert.ok( marker?.mask );
				assert.equal( marker.texture.startsWith( "/assets/images/v1696/" ), on && !MARKER_SHARED );
				assert.deepEqual( marker.mask.rect, [ x + 14, on ? 55 : 57, 105, 105 ] );
			} finally {
				f.dispose();
			}
		});
	}
}

for ( const on of [ false, true ] ) {
	test(`the movement speed shows over the dial only when asked for, later skin ${on}`, () => {
		const f = uiFixture();
		const plates = () =>
			(f.scenes.at( -1 )?.quads ?? []).filter( q =>
				!q.texture && q.rect[0] === 1024 - 129 + 36 && q.rect[2] === 60 && q.rect[3] === 13
			);
		try {
			f.state.width = 1024;
			f.state.height = 768;
			f.state.entities = [ { .../** @type {any} */ (f.state.entities[0]), walkSpeed: 16, runSpeed: 50 } ];
			const show = /** @param {boolean} movementSpeed @param {number} at */ ( movementSpeed, at ) => {
				f.ui.event(
					/** @type {any} */ ({
						kind: "experimental-preferences",
						value: { v1696Interface: on, movementSpeed }
					})
				);
				for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, at + i * 50 );
			};
			show( false, 1000 );
			assert.equal( plates().length, 0 );
			show( true, 5000 );
			assert.equal( plates().length, 1 );
			assert.equal( plates()[0]?.rect[1], on ? 135 : 137 );
		} finally {
			f.dispose();
		}
	});
}

test("minimap falls back while the later layout is unavailable", () => {
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
		"/assets/data/res-ui-v1696/minimap.json": { absent: true }
	} );
	try {
		f.state.width = 1024;
		f.state.height = 768;
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		let semantics = null;
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 1000 + i * 50 ) ?? semantics;
		assert.deepEqual( semantics?.hudCorner, [ 895, 0, 140, 184 ] );
		assert.deepEqual( semantics?.controls.find( c => c.id === "minimap-in" )?.rect, [ 1002, 136, 20, 20 ] );
	} finally {
		f.dispose();
	}
});
