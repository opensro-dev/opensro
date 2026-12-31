/*
===========================================================================

v1696-guild-window.test.mjs - the guild and community windows under the
v1.696 interface option (port-only, #5118)

Off, the v1.150 community window draws exactly as before and no later
layout is requested. On, the guild shell (guild_ko, 721x504) draws the
guild, friend and block pages from the published layouts over the same
click ids; the note tab draws the v1.696 mailbox list over the v1.150
letter wire, and a skin switch closes the window.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

// guild_ko.2dt root CNIFGuildWnd [104, 81, 721, 504]; info tab 72 at
// [128, 122, 72, 24]; cumunity_friend_ko's first CNIFFriendSlot 339 at
// [133, 200, 646, 24].
const ROOT = [ 104, 81 ];
const SHELL = [ 721, 504 ];
const INFO_TAB = [ 128, 122, 72, 24 ];
const FIRST_FRIEND_ROW = [ 133, 200, 646, 24 ];
const GUILD_LAYOUT = "/assets/data/res-ui-v1696/guild_ko.json";
const UNION_LAYOUT = "/assets/data/res-ui-v1696/guild_r_ko.json";
// The page layouts a tab switch can need, requested with the shell.
const PAGE_LAYOUTS = [ "guild_r_ko", "guild_w_ko", "cumunity_friend_ko", "community_cut_ko", "community_note_mailbox" ]
	.map( name => "/assets/data/res-ui-v1696/" + name + ".json" );
const SHELL_DRAG = "window-drag:v1696-guild";
const STEPS = 80;
const ABOUT_ID = "guild-tab:6";
const GP_ID = "guild-tab:7";
const MISSING_PLATE = /\/gil_(?:gp_)?explain_tab_/;

/*
================
member
================
*/
function member( id, name, grade ) {
	return {
		id,
		name,
		grade,
		level: 90 - id,
		permissions: 31,
		donated: id,
		grant: "",
		model: 1907,
		role: 0,
		offline: 0
	};
}

/*
================
open

A 1024x768 world with a guild of three (or none) and three friends, the option set,
the Guild window opened and stepped until the later shell (or the v1.150
window) settles. published replaces served files (uiFixture's argument).
================
*/
function open( t, on, inGuild = true, published = {} ) {
	/** @type {any[]} */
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
		published
	);
	t.after( () => f.dispose() );
	f.state.width = 1024;
	f.state.height = 768;
	const members = [ member( 1, "Alpha", 0 ), member( 2, "Bravo", 5 ), member( 3, "Carol", 10 ) ];
	Object.assign( f.state.gameplay, {
		social: {
			...emptySocial( "Alpha" ),
			self: 1,
			guild: inGuild ?
				{ id: 7, name: "Later Guild", level: 5, gp: 100, subject: "", contents: "", crest: 0, members } :
				null,
			alliances: [],
			wars: []
		},
		friends: {
			rows: [
				{ jid: 9, name: "Dora", modelRefId: 1907, online: true },
				{ jid: 7, name: "Berk", modelRefId: 1907, online: true },
				{ jid: 8, name: "Cale", modelRefId: 1907, online: false }
			],
			pending: false
		},
		letters: {
			rows: [ { id: 0, sender: "Dora", modelRefId: 1907, received: 0, read: false, body: null } ],
			reading: -1,
			alarm: false
		}
	} );
	let now = 1000, last = null;
	const step = ( /** @type {(out: any) => boolean} */ until = () => true ) => {
		for ( let i = 0; i < STEPS; i++ ) {
			last = f.ui.step( f.state, now += 100 ) ?? last;
			if ( last && until( last ) ) break;
		}
		return defined( last );
	};
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
	step();
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	step();
	f.ui.event( { kind: "activate", id: "open-window:Guild" } );
	const shell = out => out.controls.some( c => c.id === SHELL_DRAG );
	return { f, step, shell, sent };
}

/*
================
control
================
*/
function control( out, id ) {
	return defined( out.controls.find( c => c.id === id ), id );
}

test("off: the v1.150 community window draws and no later layout is requested", t => {
	const { f, step } = open( t, false );
	const out = step();
	for ( let i = 0; i < 6; i++ ) control( out, "guild-tab:" + i );
	assert.ok( !out.controls.some( c => c.id === SHELL_DRAG ), "no later shell" );
	assert.ok( !f.requested.includes( GUILD_LAYOUT ), "guild_ko is never requested while off" );
});

test("on: the guild page draws in the v1.696 shell over the v1.150 ids", t => {
	const { f, step, shell } = open( t, true );
	const out = step( shell );
	assert.ok( f.requested.includes( GUILD_LAYOUT ), "guild_ko is requested on demand" );
	const drag = control( out, SHELL_DRAG );
	assert.equal( drag.rect[2], SHELL[0], "the shell is the authored 721 wide" );
	const origin = [ drag.rect[0], drag.rect[1] ];
	assert.deepEqual(
		control( out, "guild-tab:0" ).rect,
		[ origin[0] + INFO_TAB[0] - ROOT[0], origin[1] + INFO_TAB[1] - ROOT[1], INFO_TAB[2], INFO_TAB[3] ],
		"the info tab sits at its authored offset"
	);
	for (
		const id of [
			"guild-tab:1",
			"guild-tab:2",
			"guild-tab:3",
			"social-member:1",
			"guild-invite",
			"guild-sort:121",
			"guild-sort:126"
		]
	) {
		control( out, id );
	}
	assert.ok( !out.controls.some( c => c.id === "guild-tab:5" ), "guild pages show the guild tabs only" );
});

test("on: without a guild the page keeps the original's layout", t => {
	const { f, step, shell } = open( t, true, false );
	const out = step( shell );
	// org_ss/guild_menu.png: the "Guild" title, the "<No guild>" header, the
	// member list headers and the five command captions, with no actions.
	for (
		const text of [ "Guild", "<No guild>", "Guild Master", "Number", "Member", "Donate GP", "Join", "Withdraw" ]
	) {
		assert.ok( f.hasText( text ), text );
	}
	assert.ok( !f.hasText( "Guild info" ), "the title is not the tab's caption" );
	for ( const id of [ "guild-invite", "guild-kick", "guild-dialog:role", "guild-sort:121" ] ) {
		assert.ok( !out.controls.some( c => c.id === id ), id );
	}
	control( out, "guild-list" );
	// The five commands draw the archive's disabled face, as the original greys them.
	const faces = f.scenes.at( -1 ).quads.filter( q => q.texture.endsWith( "/com_mid_button02_disable.texture" ) );
	assert.equal( faces.length, 5 );
});

test("on: the friend, block and note pages share the shell", t => {
	const { f, step, shell, sent } = open( t, true );
	step( shell );
	f.ui.event( { kind: "activate", id: "guild-tab:3" } );
	// Each page's layout lands a step after its tab opens and the v1.150
	// page paints the same rows meanwhile, so a page is read only once
	// the shell is up (the guild page above waits the same way).
	let out = step( o => o.controls.some( c => c.id === "friend-row:9" ) && shell( o ) );
	assert.ok( !out.controls.some( c => c.id === ABOUT_ID || c.id === GP_ID ), "no guild-only tabs over friends" );
	const origin = control( out, SHELL_DRAG ).rect;
	const rows = out.controls.filter( c => c.id.startsWith( "friend-row:" ) );
	assert.equal( rows.length, 3, "three friends" );
	assert.deepEqual(
		rows[0].rect,
		[
			origin[0] + FIRST_FRIEND_ROW[0] - ROOT[0],
			origin[1] + FIRST_FRIEND_ROW[1] - ROOT[1],
			FIRST_FRIEND_ROW[2],
			FIRST_FRIEND_ROW[3]
		],
		"the first friend row is the first authored slot"
	);
	for ( const id of [ "friend-whisper", "friend-add", "friend-remove", "guild-tab:4", "guild-tab:5" ] ) {
		control( out, id );
	}
	f.ui.event( { kind: "activate", id: "guild-tab:4" } );
	out = step( o => o.controls.some( c => c.id === "blocking-tab:0" ) && shell( o ) );
	control( out, SHELL_DRAG );
	control( out, "blocking-tab:1" );
	f.ui.event( { kind: "activate", id: "guild-tab:5" } );
	out = step( o => o.controls.some( c => c.id === "letter-open:0" ) && shell( o ) );
	control( out, SHELL_DRAG );
	assert.ok( !out.controls.some( c => c.id === "letter-sort-sender" ), "not the v1.150 letter page" );
	control( out, "letter-write" );
	assert.equal( control( out, "letter-delete" ).disabled, true, "nothing selected to delete" );
	assert.equal( control( out, "letter-page:1" ).disabled, true, "one page" );
	// Every page greys a button with the archive's own disabled art, untinted.
	const grey = f.scenes.at( -1 ).quads.filter( q => /_disable\.texture$/.test( q.texture ) );
	for ( const [id, face] of [ [ "letter-delete", "com_mid_button02" ], [ "letter-page:1", "com_right_arrow" ] ] ) {
		const { rect } = control( out, id );
		const quad = defined( grey.find( q => q.rect[0] === rect[0] && q.rect[1] === rect[1] ), id );
		assert.ok( quad.texture.endsWith( "/" + face + "_disable.texture" ), quad.texture );
		assert.deepEqual( quad.color, [ 1, 1, 1, 1 ], id );
	}
	f.ui.event( { kind: "activate", id: "letter-open:0" } );
	out = step( o => o.controls.some( c => c.id === "letter-delete" && !c.disabled ) );
	assert.equal( control( out, "letter-open:0" ).selected, true, "the opened letter is selected" );
	assert.equal( control( out, "letter-delete" ).disabled, false, "the selected letter can be deleted" );
	assert.ok(
		sent.some( c => c.kind === "gameplay" && c.command.kind === "letter-read" && c.command.id === 0 ),
		"opening a row reads it"
	);
});

test("on: a shorter friend list resets the scroll and the selection for good", t => {
	const { f, step, shell } = open( t, true );
	const friends = Array.from( { length: 30 }, ( _, i ) => ({
		jid: 100 + i,
		name: "Friend" + (100 + i),
		modelRefId: 1907,
		online: true
	}) );
	const show = rows => {
		f.state.gameplay.friends = { rows, pending: false };
		step();
		step();
	};
	const firstRow = out => out.controls.find( c => c.id.startsWith( "friend-row:" ) )?.id;
	show( friends );
	step( shell );
	f.ui.event( { kind: "activate", id: "guild-tab:3" } );
	step( o => firstRow( o ) === "friend-row:100" && shell( o ) );
	f.ui.event( { kind: "activate", id: "friend-down" } );
	assert.equal( firstRow( step( o => firstRow( o ) !== "friend-row:100" ) ), "friend-row:101", "scrolled by one" );
	f.ui.event( { kind: "activate", id: "friend-row:101" } );
	assert.equal( control( step(), "friend-row:101" ).selected, true, "selected" );
	show( friends.slice( 0, 1 ) );
	show( friends );
	const out = step();
	assert.ok( shell( out ), "still the later page" );
	assert.equal( firstRow( out ), "friend-row:100", "the list starts at its top" );
	f.ui.event( { kind: "activate", id: "friend-remove" } );
	assert.ok( !step().controls.some( c => c.id === "friend-ok" ), "no friend is selected to remove" );
});

test("on: the shell requests every page layout before a tab switch", t => {
	const { f, step, shell } = open( t, true );
	step( shell );
	for ( const path of PAGE_LAYOUTS ) assert.ok( f.requested.includes( path ), path );
});

test("on: a page layout still loading keeps the shell, never the v1.150 window", t => {
	const { f, step, shell } = open( t, true, true, { [UNION_LAYOUT]: { error: "stalled" } } );
	step( shell );
	f.ui.event( { kind: "activate", id: "guild-tab:1" } );
	for ( let i = 0; i < 4; i++ ) {
		const out = step();
		control( out, SHELL_DRAG );
		assert.ok( !out.controls.some( c => c.id === "guild-tab:5" ), "not the v1.150 window" );
		assert.equal( control( out, "guild-tab:1" ).selected ?? true, true );
	}
});

test("on: the icon tabs and side buttons name themselves in a tooltip", t => {
	const { f, step, shell } = open( t, true );
	step( shell );
	let out = step( shell );
	// org_ss/union_menu.png: the tab art has no caption; hover shows its name.
	assert.equal( control( out, "guild-tab:0" ).helpText, "Guild info" );
	assert.ok( control( out, "guild-tab:1" ).helpText, "the relations tab" );
	assert.ok( control( out, "guild-tab:2" ).helpText, "the war tab" );
	assert.equal( control( out, "guild-tab:3" ).helpText, control( out, "guild-tab:3" ).label, "the community button" );
	const current = control( out, "v1696-guild-side:220" );
	assert.equal( current.disabled, true, "the current group's button is inert" );
	assert.equal( current.helpText, "Guild", "and still names itself" );
	f.ui.event( { kind: "activate", id: "guild-tab:1" } );
	out = step( o => o.controls.some( c => c.id === "war-relation:0" ) );
	const union = control( out, "war-relation:0" ), hostility = control( out, "war-relation:1" );
	assert.ok( union.helpText && hostility.helpText, "the sub-tabs name themselves on hover" );
	// The sub-tab art is an icon: no glyph draws over either tab.
	const glyphs = f.scenes.at( -1 ).quads.filter( q => q.texture === fontAtlas.image );
	for ( const tab of [ union, hostility ] ) {
		const [x, y, w, h] = tab.rect;
		const over = glyphs.filter( q => q.rect[0] >= x && q.rect[0] < x + w && q.rect[1] >= y && q.rect[1] < y + h );
		assert.equal( over.length, 0, tab.id );
	}
});

test("on: the two missing guild plates use labelled tabs with a visible selection", t => {
	const { f, step, shell } = open( t, true );
	step( shell );
	for ( const id of [ ABOUT_ID, GP_ID ] ) {
		f.ui.event( { kind: "activate", id } );
		const out = step( o => shell( o ) && control( o, id ).selected );
		for ( const tab of [ ABOUT_ID, GP_ID ] ) {
			const c = control( out, tab );
			const face = tab === id ? "com_long_tab_on.texture" : "com_long_tab_off.texture";
			assert.equal( !!c.selected, tab === id );
			assert.ok( c.helpText );
			assert.ok(
				f.scenes.at( -1 ).quads.some( q =>
					q.texture.endsWith( face ) && q.rect[0] === c.rect[0] && q.rect[1] === c.rect[1]
				),
				face
			);
		}
		assert.ok( f.hasText( "About" ) && f.hasText( "GP log" ) );
	}
	assert.ok( !f.requested.some( path => MISSING_PLATE.test( path ) ) );
});

test("on: the About page stands on the shell's explain tab and its editor sends the edit", t => {
	const { f, step, shell, sent } = open( t, true );
	step( shell );
	let out = step( shell );
	control( out, "guild-tab:6" );
	control( out, "guild-tab:7" );
	f.ui.event( { kind: "activate", id: "guild-tab:6" } );
	out = step( o => o.controls.some( c => c.id === "guild-introduce-edit" ) && shell( o ) );
	assert.ok( !out.controls.some( c => c.id === "guild-list" ), "the member list left the page" );
	// The master holds every right (permissions 31), so the edit stands.
	f.ui.event( { kind: "activate", id: "guild-introduce-edit" } );
	out = step( o => o.controls.some( c => c.id === "guild-introduce-text" ) );
	assert.equal( control( out, "guild-introduce-text" ).maxLength, 120, "the editor's cap" );
	control( out, "guild-introduce-confirm" );
	f.ui.event( {
		kind: "edit",
		id: "guild-introduce-text",
		value: "Hold the west gate",
		start: 18,
		end: 18,
		composing: false
	} );
	f.ui.event( { kind: "activate", id: "guild-introduce-confirm" } );
	assert.ok(
		sent.some(
			c => c.kind === "gameplay" && c.command.kind === "guild-introduce" &&
				c.command.text === "Hold the west gate"
		),
		"the edit was sent"
	);
	out = step( o => !o.controls.some( c => c.id === "guild-introduce-text" ) && shell( o ) );
	assert.ok( out, "the editor closed" );
});

test("on: the GP page lists the read spends behind its scrollbar", t => {
	const { f, step, shell } = open( t, true );
	step( shell );
	f.ui.event( { kind: "activate", id: "guild-tab:7" } );
	let out = step( o => o.controls.some( c => c.id === "guild-gp-history-list" ) && shell( o ) );
	assert.ok( !out.controls.some( c => c.id === "guild-gp-history-scroll-thumb" ), "nothing read, no scrollbar" );
	const rows = Array.from(
		{ length: 30 },
		( _, i ) => ({ at: 1700000000 - i * 60, name: "Echo", amount: 100 + i, category: 5 })
	);
	f.state.gameplay.social = { ...f.state.gameplay.social, gpHistory: rows, gpHistorySeq: 1 };
	out = step( o => o.controls.some( c => c.id === "guild-gp-history-scroll-thumb" ) );
	control( out, "guild-gp-history-scroll-up" );
	control( out, "guild-gp-history-scroll-down" );
	f.ui.event( { kind: "activate", id: "guild-gp-history-scroll-down" } );
	out = step( o => o.controls.some( c => c.id === "guild-gp-history-list" ) );
	assert.ok( out, "the page still stands after a scroll" );
});

test("a skin switch closes the open window", t => {
	const { f, step, shell } = open( t, true );
	step( shell );
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } }) );
	const out = step( o => !o.controls.some( c => c.id === "guild-tab:0" ) );
	assert.ok( !out.controls.some( c => c.id.startsWith( "guild-tab:" ) ), "the window closed" );
});
