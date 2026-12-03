/*
===========================================================================
v1696-windows-ui.test.mjs - optional windows are loaded on demand
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const windows = [ "ifitemmallusepoint", "ifitemmallconfirmslot", "ifghachaselectwnd", "ifcosinfo" ];
const resWindows = [ "stallnetwork", "nifstallnetworkmsgbox" ];
test("closed later windows are not requested", () => {
	const f = uiFixture();
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		for ( const name of windows ) assert.ok( !f.requested.includes( `/assets/cif/layouts-v1696/${name}.json` ) );
		for ( const name of resWindows ) assert.ok( !f.requested.includes( `/assets/data/res-ui-v1696/${name}.json` ) );
	} finally {
		f.ui.dispose();
	}
});

const { emptyStall } = await import( "../../src/engine/foundation/gameplay/stall.ts" );
test("the network and purchase controls use the optional authored geometry", () => {
	/** @type {Record<string, number[]>} */
	const off = {};
	for ( const enabled of [ false, true ] ) {
		const f = uiFixture();
		try {
			const item = {
				slot: 13,
				refObjId: 1,
				typeFlags: 0x6c,
				quantity: 2,
				plus: 0,
				durability: 0,
				variance: "0",
				magic: [],
				name: "Potion",
				icon: "item/etc/hp_potion_01.ddj"
			};
			const offer = { slot: 0, bagSlot: 13, quantity: 2, price: 123, item, owner: 2, serial: 1 };
			f.state.gameplay.stall = /** @type {any} */ ({
				...emptyStall(),
				network: { ...emptyStall().network, open: true, rows: [ offer ], pages: 1 }
			});
			if ( enabled ) {
				f.ui.event(
					/** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } })
				);
			}
			let frame;
			for ( let i = 0; i < 60; i++ ) frame = f.ui.step( f.state, 1000 + i * 100 ) ?? frame;
			assert.ok( frame );
			const control = id => frame.controls.find( c => c.id === id );
			assert.ok( control( "stall-net-search" ) );
			assert.ok( control( "stall-net-buy" ) );
			assert.equal( f.requested.includes( "/assets/data/res-ui-v1696/stallnetwork.json" ), enabled );
			if ( !enabled ) {
				off.search = control( "stall-net-search" ).rect;
				off.buy = control( "stall-net-buy" ).rect;
				continue;
			}
			// stallnetwork.2dt: search 4 at 668,182 and buy 18 at 668,610 (112x24), level sort 1398 at 198,215
			// (85x24), all in file coordinates; the v1.150 window places them elsewhere.
			const search = control( "stall-net-search" ).rect,
				at = rect => [ rect[0] - search[0], rect[1] - search[1] ];
			assert.notDeepEqual( search, off.search );
			assert.notDeepEqual( control( "stall-net-buy" ).rect, off.buy );
			assert.deepEqual( search.slice( 2 ), [ 112, 24 ] );
			assert.deepEqual( [
				...at( control( "stall-net-buy" ).rect ),
				...control( "stall-net-buy" ).rect.slice( 2 )
			], [
				0,
				428,
				112,
				24
			] );
			const level = control( "stall-net-sort:level" ).rect;
			assert.deepEqual( [ ...at( level ), ...level.slice( 2 ) ], [ -470, 33, 85, 24 ] );
			assert.ok( control( "stall-net-row:0" ) );
			assert.equal( control( "stall-net-whisper" ), undefined );
			// The 150 root (134,94, 662x561) blocks clicks like the v1.150 frame does: its gold label
			// area (164,608) is no control, yet the world must not take the click.
			assert.ok( f.ui.blocks( search[0] - 504 + 5, search[1] + 426 + 5 ) );
			f.ui.event( { kind: "activate", id: "stall-net-row:0" } );
			for ( let i = 0; i < 5; i++ ) frame = f.ui.step( f.state, 8000 + i * 100 ) ?? frame;
			f.ui.event( { kind: "activate", id: "stall-net-buy" } );
			for ( let i = 0; i < 30; i++ ) frame = f.ui.step( f.state, 9000 + i * 100 ) ?? frame;
			const ok = control( "stall-prompt-ok" ), cancel = control( "stall-prompt-cancel" );
			assert.ok( ok && cancel );
			assert.deepEqual( [ cancel.rect[0] - ok.rect[0], cancel.rect[1] - ok.rect[1], ...ok.rect.slice( 2 ) ], [
				92,
				0,
				76,
				24
			] );
		} finally {
			f.ui.dispose();
		}
	}
});
