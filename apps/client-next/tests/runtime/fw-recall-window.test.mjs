/*
===========================================================================

fw-recall-window.test.mjs - the recall roster window (#5281)

The Forgotten World recall roster (0xB519, #4896) is the v1.188 client's
CNIFSummonPartyUserWnd, drawn over res_ui/nifsummonpartyuserwnd.2dt
(party-recall-view.ts). These tests drive the production UI over a
published layout with the same control tree (root 214, Summon button 7,
header bars 9..12, member slots 13 and 18 with statics 14..17): the four
headers and the cells read back, a click selects a row, Summon sends the
selected member and then waits, and Escape closes the window. Rules:
forgotten-world-party-recall-exit-v1188.md, claim 5.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const LAYOUT_PATH = "/assets/data/res-ui/nifsummonpartyuserwnd.json";
const SELF_ID = 11;
const POSSIBLE_ID = 33;
const IMPOSSIBLE_ID = 44;
const ATTENDANT_GID = 17;
// The native status bytes (finding claim 3).
const RECALL_POSSIBLE = 2;
const RECALL_IMPOSSIBLE = 3;
// 607C20: a pick holds its row for 20 s.
const PICK_WAIT_MS = 20000;
const SUMMON = "party-recall-summon";
const ROW = "party-recall-row:";

/*
================
control

One published layout record, the importer's shape.
================
*/
function control( key, parent, type, rect, extra = {} ) {
	return {
		key,
		id: Number( key.split( "/" ).at( -1 ) ),
		parent,
		children: /** @type {string[]} */ ([]),
		type,
		className: "",
		rect,
		frame: "",
		texture: "",
		text: "",
		textKey: "",
		color: 4294967295,
		flags: 0,
		rootWord: 0,
		...extra
	};
}

/*
================
layoutFile

The window's control tree with the retail rects and keys; the art names
are the archive's.
================
*/
function layoutFile() {
	const bar = "interface/ifcommon/com_bar02_left.ddj";
	const controls = [
		control( "214", null, 0, [ 362, 176, 496, 320 ], {
			frame: "interface/frame/mframe_wnd_",
			textKey: "UIIT_PAG_PARTY_SUMMON",
			rootWord: 1
		} ),
		control( "7", "214", 4, [ 740, 445, 96, 28 ], {
			texture: "interface/ifcommon/com_mid_button03.ddj",
			textKey: "UIIT_CTL_PARTY_SUMMON"
		} ),
		control( "9", "214", 15, [ 384, 227, 176, 24 ], {
			texture: bar,
			textKey: "UIIT_STT_PARTY_SUMMON_MEMBER_NAME"
		} ),
		control( "10", "214", 15, [ 560, 227, 106, 24 ], {
			texture: bar,
			textKey: "UIIT_STT_PARTY_SUMMON_ENTRANCE"
		} ),
		control( "11", "214", 15, [ 666, 227, 62, 24 ], { texture: bar, textKey: "PARAM_LV" } ),
		control( "12", "214", 15, [ 728, 227, 108, 24 ], {
			texture: bar,
			textKey: "UIIT_STT_PARTY_SUMMON_LIMIT_TIME"
		} )
	];
	for ( const { slot, y } of [ { slot: "13", y: 249 }, { slot: "18", y: 272 } ] ) {
		controls.push( control( slot, "214", 15, [ 384, y, 451, 24 ], {
			className: "CNIFSummonPartyUserSlot",
			texture: "interface/ifcommon/com_bar01_left.ddj",
			children: [ "14", "15", "16", "17" ].map( cell => slot + "/" + cell )
		} ) );
		controls.push(
			control( slot + "/14", slot, 5, [ 391, y + 5, 166, 16 ] ),
			control( slot + "/15", slot, 5, [ 563, y + 5, 99, 16 ] ),
			control( slot + "/16", slot, 5, [ 679, y + 5, 40, 16 ] ),
			control( slot + "/17", slot, 5, [ 730, y + 5, 101, 16 ] )
		);
	}
	controls[0].children = controls.filter( c => c.parent === "214" ).map( c => c.key );
	return Buffer.from( JSON.stringify( {
		format: "res-ui-layout",
		version: 1,
		name: "nifsummonpartyuserwnd",
		root: "214",
		controls
	} ) );
}

/*
================
member
================
*/
function member( id, name ) {
	return { id, name, model: 0, level: 110, status: 0, region: 0, x: 0, y: 0, z: 0, war: 0 };
}

/*
================
openRecall

A leader's fixture with the recall window up: the attendant's Summon party
row arms it, then a roster arrives with a possible and an impossible row.
================
*/
function openRecall() {
	const sent = [];
	const f = uiFixture(
		command => sent.push( command ),
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{ [LAYOUT_PATH]: layoutFile() }
	);
	for ( let t = 0; t < 1000; t += 100 ) f.ui.step( f.state, t );
	f.state.gameplay = {
		...f.state.gameplay,
		npcConversation: { phase: "menu", gid: ATTENDANT_GID },
		social: {
			...f.state.gameplay.social,
			leader: SELF_ID,
			self: SELF_ID,
			members: [ member( SELF_ID, "Me" ), member( POSSIBLE_ID, "Dung" ), member( IMPOSSIBLE_ID, "Hyp" ) ]
		}
	};
	f.ui.step( f.state, 1100 );
	f.ui.event( { kind: "activate", id: "npc-party-recall" } );
	f.state.gameplay = {
		...f.state.gameplay,
		npcConversation: { phase: "closed" },
		social: {
			...f.state.gameplay.social,
			partyRecall: {
				rows: [
					{ gid: POSSIBLE_ID, status: RECALL_POSSIBLE, level: 110, cooldownMinutes: 0 },
					{ gid: IMPOSSIBLE_ID, status: RECALL_IMPOSSIBLE, level: 110, cooldownMinutes: 42 }
				]
			}
		}
	};
	f.ui.step( f.state, 1200 );
	assert.ok( f.presented()?.controls.some( c => c.id === "party-recall-window-body" ), "the window is open" );
	return { f, sent };
}

/*
================
controlById
================
*/
function controlById( f, id ) {
	return f.presented()?.controls.find( c => c.id === id );
}

/*
================
picks
================
*/
function picks( sent ) {
	return sent.filter( command => command.command?.kind === "party-recall-pick" ).map( c => c.command.gid );
}

test("the recall window draws the native headers and every row's cells", () => {
	const { f } = openRecall();
	try {
		assert.ok( controlById( f, "party-recall-close" ), "the title bar's close" );
		for ( const caption of [ "Party Member Name", "Eligibility", "Level", "Time Limit for Entry" ] ) {
			assert.ok( f.hasText( caption ), caption );
		}
		assert.ok( f.hasText( "Dung" ) && f.hasText( "Possible" ) && f.hasText( "0 Minutes" ) );
		assert.ok( f.hasText( "Hyp" ) && f.hasText( "Impossible" ) && f.hasText( "42 Minutes" ) );
		assert.ok( f.hasText( "Summon" ) );
		// The impossible row carries the native tooltip; the possible one none.
		assert.match( controlById( f, ROW + IMPOSSIBLE_ID ).helpText, /cannot be summoned/ );
		assert.equal( controlById( f, ROW + POSSIBLE_ID ).helpText, undefined );
	} finally {
		f.dispose();
	}
});

test("Summon is enabled only for a selected possible row", () => {
	const { f, sent } = openRecall();
	try {
		assert.equal( controlById( f, SUMMON ), undefined, "nothing selected" );
		f.ui.event( { kind: "activate", id: ROW + IMPOSSIBLE_ID } );
		f.ui.step( f.state, 1300 );
		assert.equal( controlById( f, ROW + IMPOSSIBLE_ID ).selected, true );
		assert.equal( controlById( f, SUMMON ), undefined, "an impossible row cannot be summoned" );
		f.ui.event( { kind: "activate", id: ROW + POSSIBLE_ID } );
		f.ui.step( f.state, 1400 );
		assert.equal( controlById( f, ROW + POSSIBLE_ID ).selected, true );
		assert.equal( controlById( f, ROW + IMPOSSIBLE_ID ).selected, false );
		assert.ok( controlById( f, SUMMON ), "a possible row arms Summon" );
		assert.deepEqual( picks( sent ), [], "selecting a row sends nothing" );
	} finally {
		f.dispose();
	}
});

test("Summon sends the selected member, then holds the row for 20 seconds", () => {
	const { f, sent } = openRecall();
	try {
		f.ui.event( { kind: "activate", id: ROW + POSSIBLE_ID } );
		f.ui.step( f.state, 1300 );
		f.ui.event( { kind: "activate", id: SUMMON } );
		f.ui.step( f.state, 1400 );
		assert.deepEqual( picks( sent ), [ POSSIBLE_ID ] );
		assert.equal( controlById( f, SUMMON ), undefined, "the row waits" );
		f.ui.step( f.state, 1300 + PICK_WAIT_MS - 1 );
		assert.equal( controlById( f, SUMMON ), undefined, "still waiting" );
		f.ui.step( f.state, 1400 + PICK_WAIT_MS );
		assert.ok( controlById( f, SUMMON ), "the wait ended" );
	} finally {
		f.dispose();
	}
});

test("Escape closes the recall window", () => {
	const { f } = openRecall();
	try {
		f.ui.event( { kind: "key", code: "Escape" } );
		f.ui.step( f.state, 1300 );
		assert.equal( controlById( f, "party-recall-window-body" ), undefined );
	} finally {
		f.dispose();
	}
});
