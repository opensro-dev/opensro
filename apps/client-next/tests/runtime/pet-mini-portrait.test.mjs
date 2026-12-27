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

// The reader of the pointer kind runs once per UI: each test names its own.
let touchScreen = false;
globalThis.matchMedia = /** @type {typeof globalThis.matchMedia} */ (
	/** @type {unknown} */ (() => ({ matches: touchScreen, media: "(pointer: coarse)" }))
);

// COS_P_WOLF_001 (characterdata 6106): icon cos\cos_p_wolf_01.ddj.
const WOLF = 6106;
const WOLF_RECORD = {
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
};
// The stats page beside the portrait (GDR_PMI_STA_CINFOBG).
const STATS_PAGE_WIDTH = 135, STATS_PAGE_HEIGHT = 189;
// The minimap in the right corner: its own width, and its height with room to spare.
// A window this low has no room but over the minimap's picture.
const LOW_WINDOW = 320;
const MINIMAP_WIDTH = 129, MINIMAP_HEIGHT = 180;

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
		f.state.gameplay.cosRecords = [ { ...WOLF_RECORD } ];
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

Where the pet panel, its picture and the stats page are drawn, with the page
closed, open and closed again, and the clickable parts the panel overlaps.
================
*/
function petPanelWithStats( preferences, [width, height, touch] = [ 1024, 768, false ] ) {
	touchScreen = touch;
	const f = uiFixture();
	try {
		Object.assign( f.state, { width, height } );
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
			const controls = semantics?.controls ?? [];
			const button = controls.find( c => c.id === "pet-mini-open" )?.rect;
			places.push( {
				button,
				face: quads.find( q => q.texture.endsWith( "/playerminiinfo/pmi_pet_face.texture" ) )?.rect,
				page: quads.find( q => q.rect[2] === STATS_PAGE_WIDTH && q.rect[3] === STATS_PAGE_HEIGHT )?.rect,
				hit: controls.filter( c => c.id !== "pet-mini-open" && button && overlaps( c.rect, button ) ).map( c =>
					c.id
				)
			} );
		}
		return places;
	} finally {
		f.dispose();
	}
}

/*
================
overlaps
================
*/
function overlaps( a, b ) {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

test("the pet panel keeps its native corner under the stats page unless its option is on", () => {
	const [closed, open, again] = petPanelWithStats( { petClickOpensWindow: true } );
	assert.ok( closed.button && closed.face && !closed.page && open.page, "both panels were drawn" );
	assert.deepEqual( [ open.button, open.face ], [ closed.button, closed.face ] );
	assert.deepEqual( again, closed );
});

// Phones on their side and upright with the touch layout, and desktops.
/** @type {[number, number, boolean][]} */
const SCREENS = [
	[ 480, 320, true ],
	[ 568, 320, true ],
	[ 640, 390, true ],
	[ 667, 375, true ],
	[ 844, 390, true ],
	[ 360, 740, true ],
	[ 480, 320, false ],
	[ 360, 740, false ],
	[ 390, 844, false ],
	[ 480, 800, false ],
	[ 800, 600, false ],
	[ 1024, 768, false ]
];
for ( const v1696Interface of [ false, true ] ) {
	for ( const screen of SCREENS ) {
		test(`Stats page in front leaves the page and every button free at ${screen.slice( 0, 2 ).join( "x" )}, v1.696 interface ${v1696Interface}`, () => {
			const [closed, open, again] = petPanelWithStats(
				{ petClickOpensWindow: true, statsPageInFront: true, v1696Interface },
				screen
			);
			assert.ok( closed.button && closed.face && open.button && open.face && open.page );
			assert.ok( !overlaps( open.button, open.page ), "the page is free" );
			assert.ok( open.button[0] + open.button[2] <= screen[0] && open.button[1] + open.button[3] <= screen[1] );
			assert.deepEqual( open.hit, [], "no other button is under the panel" );
			if ( !screen[2] && screen[1] > LOW_WINDOW ) {
				assert.ok(
					open.button[0] + open.button[2] <= screen[0] - MINIMAP_WIDTH || open.button[1] > MINIMAP_HEIGHT
				);
			}
			assert.deepEqual(
				[ open.face[0] - closed.face[0], open.face[1] - closed.face[1] ],
				[ open.button[0] - closed.button[0], open.button[1] - closed.button[1] ],
				"the picture moves with its button"
			);
			assert.deepEqual( again, closed, "closing the page puts the panel back" );
		});
	}
}

test("Stats page in front draws over the party board and takes its clicks", () => {
	for ( const statsPageInFront of [ false, true ] ) {
		const f = uiFixture();
		try {
			f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { statsPageInFront } }) );
			f.state.gameplay.social = /** @type {any} */ ({
				leader: 21,
				localName: "Player",
				members: [ 21, 22 ].map( id => ({ id, name: "Member" + id, level: 40, hp: 100, mp: 100, model: 1907 }) )
			});
			for ( const gid of [ 21, 22 ] ) {
				f.state.entities.push( { ...f.state.entities[0], gid, kind: "player", name: "Member" + gid } );
			}
			let time = 1000, semantics = null;
			const settle = () => {
				for ( let i = 0; i < 60; i++, time += 50 ) semantics = f.ui.step( f.state, time ) ?? semantics;
			};
			const rows = () => (semantics?.controls ?? []).filter( c => c.id.startsWith( "party-target:" ) );
			settle();
			const before = rows().map( row => row.rect );
			assert.ok( before.length >= 2, "both members are on the board" );
			f.ui.event( { kind: "activate", id: "ability-details" } );
			settle();
			const quads = [ ...f.scenes ].reverse().find( scene => scene?.quads )?.quads ?? [];
			const isPage = q => q.rect[2] === STATS_PAGE_WIDTH && q.rect[3] === STATS_PAGE_HEIGHT;
			const page = quads.findIndex( isPage ), rect = quads[page].rect;
			const board = quads.findLastIndex( q =>
				q.texture.includes( "/quickparty/" ) || q.texture.includes( "qp_" )
			);
			assert.ok( board >= 0, "the board has its own pictures" );
			assert.equal( page > board, statsPageInFront );
			assert.equal( rows().length, before.length, "every member stays selectable" );
			assert.equal( rows().some( row => overlaps( row.rect, rect ) ), !statsPageInFront );
		} finally {
			f.dispose();
		}
	}
});

test("a pet panel below the stats page stays over the party board and leaves every member selectable", () => {
	touchScreen = false;
	const f = uiFixture();
	try {
		Object.assign( f.state, { width: 360, height: 740 } );
		const value = { statsPageInFront: true, petClickOpensWindow: true };
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value }) );
		const ids = [ 21, 22, 23, 24 ];
		f.state.gameplay.social = /** @type {any} */ ({
			leader: 21,
			localName: "Player",
			members: ids.map( id => ({ id, name: "Member" + id, level: 40, hp: 100, mp: 100, model: 1907 }) )
		});
		for ( const gid of ids ) {
			f.state.entities.push( { ...f.state.entities[0], gid, kind: "player", name: "Member" + gid } );
		}
		f.state.gameplay.cosRecords = [ { ...WOLF_RECORD } ];
		let semantics = null, time = 1000;
		const settle = () => {
			for ( let i = 0; i < 60; i++, time += 50 ) semantics = f.ui.step( f.state, time ) ?? semantics;
		};
		settle();
		f.ui.event( { kind: "activate", id: "ability-details" } );
		settle();
		const controls = (/** @type {any} */ (semantics))?.controls ?? [],
			pet = controls.find( c => c.id === "pet-mini-open" )?.rect;
		const rows = controls.filter( c => c.id.startsWith( "party-target:" ) );
		assert.ok( pet && rows.length === ids.length );
		assert.ok(
			rows.some( row => row.rect[1] < pet[1] + pet[3] && pet[1] < row.rect[1] + row.rect[3] ),
			"a row beside it"
		);
		assert.ok( !rows.some( row => overlaps( row.rect, pet ) ) );
		const quads = [ ...f.scenes ].reverse().find( scene => scene?.quads )?.quads ?? [];
		const board = quads.findLastIndex( q => q.texture.includes( "/quickparty/" ) || q.texture.includes( "qp_" ) );
		assert.ok( quads.findIndex( q => q.texture.endsWith( "/playerminiinfo/pmi_pet_face.texture" ) ) > board );
	} finally {
		f.dispose();
	}
});
