/*
===========================================================================

pet-mini-portrait.test.mjs - the attack pet's mini window shows its portrait

CIFPetMiniInfo backs its picture with pmi_pet_face, an opaque black disc,
and draws the pet's icon over it. Drawn over the icon, the disc turned a
summoned wolf's picture black.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// COS_P_WOLF_001 (characterdata 6106): icon cos\cos_p_wolf_01.ddj.
const WOLF = 6106;
// The stats page beside the portrait (GDR_PMI_STA_CINFOBG).
const STATS_PAGE_WIDTH = 135, STATS_PAGE_HEIGHT = 189;

test("a summoned wolf's mini window draws its icon over the face disc", () => {
	const f = uiFixture();
	try {
		// The portrait assertion runs with the deviation explicitly off
		// (BUG-086 defaults it on): natively CIFPetMiniInfo has no
		// click-to-open button.
		f.ui.event(
			/** @type {any} */ ({
				kind: "experimental-preferences",
				value: { petClickOpensWindow: false }
			})
		);
		f.state.gameplay.cosRecords = [ {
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
		let semantics = null;
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 1000 + i * 50 ) ?? semantics;
		const quads = [ ...f.scenes ].reverse().find( scene => scene?.quads )?.quads ?? [];
		const face = quads.findIndex( q => q.texture.endsWith( "/playerminiinfo/pmi_pet_face.texture" ) );
		const icon = quads.findIndex( q => q.texture.endsWith( "/icon/cos/cos_p_wolf_01.texture" ) );
		assert.ok( face >= 0, "the face disc is drawn" );
		assert.ok( icon >= 0, "the wolf's icon is drawn" );
		assert.ok( icon > face, "the icon sits over the opaque face disc, not under it" );
		assert.equal(
			semantics?.controls.some( c => c.id === "pet-mini-open" ),
			false,
			"natively CIFPetMiniInfo has no click-to-open button"
		);
	} finally {
		f.dispose();
	}
});

test("Pet panel opens window defaults on so CIFPetMiniInfo and CIFCOSStatus toggle the companion window", () => {
	const commands = [];
	const f = uiFixture( c => commands.push( c ) );
	try {
		f.state.gameplay.cosRecords = [
			{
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
			},
			{
				gid: 8,
				refObjId: 100,
				band: 4,
				hp: 100,
				mp: 0,
				status: 0,
				dead: false,
				name: "Bunny",
				inventorySlot: 13,
				inventory: []
			}
		];
		let before = null;
		for ( let i = 0; i < 60; i++ ) before = f.ui.step( f.state, 1000 + i * 50 ) ?? before;
		const button = before?.controls.find( c => c.id === "pet-mini-open" );
		assert.ok( button, "the default-on button covers CIFPetMiniInfo on a fresh profile" );
		assert.equal( button.label, "Fang" );

		f.ui.event( { kind: "activate", id: "pet-mini-open" } );
		let opened = null;
		for ( let i = 0; i < 60; i++ ) opened = f.ui.step( f.state, 4000 + i * 50 ) ?? opened;
		assert.ok(
			commands.some( c => c.kind === "gameplay" && c.command.kind === "cos-select" && c.command.gid === 7 ),
			"clicking the attack pet panel selects the companion"
		);
		assert.ok(
			opened?.controls.some( c => c.id === "cos-tab:0" ),
			"clicking the attack pet panel opens CIFCos"
		);

		f.ui.event( { kind: "activate", id: "pet-mini-open" } );
		let closed = null;
		for ( let i = 0; i < 10; i++ ) closed = f.ui.step( f.state, 7000 + i * 50 ) ?? closed;
		assert.equal(
			closed?.controls.some( c => c.id === "cos-tab:0" ),
			false,
			"clicking again closes CIFCos"
		);

		commands.length = 0;
		f.ui.event( { kind: "activate", id: "cos-status:8" } );
		let pickupOpened = null;
		for ( let i = 0; i < 60; i++ ) pickupOpened = f.ui.step( f.state, 8000 + i * 50 ) ?? pickupOpened;
		assert.ok(
			commands.some( c => c.kind === "gameplay" && c.command.kind === "cos-select" && c.command.gid === 8 ),
			"clicking a pickup pet's CIFCOSStatus portrait selects the companion"
		);
		assert.ok(
			pickupOpened?.controls.some( c => c.id === "cos-tab:1" && c.selected ),
			"clicking a pickup pet's CIFCOSStatus portrait opens CIFCos on its bag tab"
		);

		f.ui.event( { kind: "activate", id: "cos-status:8" } );
		let pickupClosed = null;
		for ( let i = 0; i < 10; i++ ) pickupClosed = f.ui.step( f.state, 11500 + i * 50 ) ?? pickupClosed;
		assert.equal(
			pickupClosed?.controls.some( c => c.id === "cos-tab:0" ),
			false,
			"clicking the active companion portrait again closes CIFCos"
		);
	} finally {
		f.dispose();
	}
});

/*
================
petPanelWithStats

Where the pet panel and the stats page are drawn, with the page closed,
open and closed again.
================
*/
function petPanelWithStats( preferences ) {
	const f = uiFixture();
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: preferences }) );
		f.state.gameplay.cosRecords = [ {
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
		let time = 1000, semantics = null;
		const places = [];
		for ( let press = 0; press < 3; press++ ) {
			if ( press ) f.ui.event( { kind: "activate", id: "ability-details" } );
			for ( let i = 0; i < 60; i++, time += 50 ) semantics = f.ui.step( f.state, time ) ?? semantics;
			const quads = [ ...f.scenes ].reverse().find( scene => scene?.quads )?.quads ?? [];
			places.push( {
				button: semantics?.controls.find( c => c.id === "pet-mini-open" )?.rect,
				face: quads.find( q => q.texture.endsWith( "/playerminiinfo/pmi_pet_face.texture" ) )?.rect,
				page: quads.find( q => q.rect[2] === STATS_PAGE_WIDTH && q.rect[3] === STATS_PAGE_HEIGHT )?.rect
			} );
		}
		return places;
	} finally {
		f.dispose();
	}
}

test("the pet panel keeps its native corner under the stats page unless its option is on", () => {
	const [closed, open, again] = petPanelWithStats( { petClickOpensWindow: true } );
	assert.ok( closed.button && closed.face && !closed.page && open.page, "both panels were drawn" );
	assert.deepEqual( [ open.button, open.face ], [ closed.button, closed.face ] );
	assert.deepEqual( again, closed );
});

for ( const v1696Interface of [ false, true ] ) {
	test(`Pet panel below stats moves the whole panel under the open page, v1.696 interface ${v1696Interface}`, () => {
		const [closed, open, again] = petPanelWithStats( {
			petClickOpensWindow: true,
			petPanelBelowStats: true,
			v1696Interface
		} );
		assert.ok( closed.button && closed.face && open.button && open.face && open.page );
		const drop = open.button[1] - closed.button[1];
		assert.ok( drop > 0, "the open page moves the panel down" );
		assert.equal( open.face[1] - closed.face[1], drop, "the picture moves with its button" );
		assert.equal( open.button[0], closed.button[0] );
		assert.ok( open.button[1] >= open.page[1] + open.page[3], "nothing overlaps" );
		assert.deepEqual( again, closed, "closing the page puts the panel back" );
	});
}
