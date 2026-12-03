/*
===========================================================================

ui-control-behaviour.test.mjs - controls do what they say, checked by use

Each test drives the production HUD the way a player does (a click, a key,
a wheel turn, a typed field) and asserts the effect: which window opened,
which rows the list shows, in which order. None compares against a recorded
table, so a test fails only when the behaviour changes.

Each test is pinned by a planted regression that the panel sweep, the scene
goldens and the action census all missed (#5067, 2026-12-03):
	academy-open    the World button opening the wrong window
	academy-search  the search button no longer applying the filter
	academy-sort    a sort header that never turns descending
	guild wheel     the wheel over the Guild window doing nothing

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { academyBootstrap } = await import( "../../src/engine/foundation/gameplay/academy.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const STEP_MS = 100;
const STEPS_PER_SETTLE = 6;
const ACADEMY_LEVEL = 20; // under 40 and not a member: the World HUD offers the Academy
const ACADEMY_ROW_PREFIX = "academy-row:";
const GUILD_MEMBER_PREFIX = "social-member:";
const SELF = 5;
const GUILD_MEMBERS = 30; // more than the member list shows at once
const FIRST_OTHER_MEMBER = 100;
const MEMBER_MODEL = 1907;
const WHEEL_DOWN = 3;

/*
================
settle

Step the HUD until its asset loads and window changes have published, and
return the controls it last presented. A step returns semantics only when
they changed, so the last ones returned are the current ones.
================
*/
function settle( f ) {
	for ( let i = 0; i < STEPS_PER_SETTLE; i++ ) f.last = f.ui.step( f.state, f.now += STEP_MS ) ?? f.last;
	return f.last?.controls ?? [];
}

/*
================
fixture
================
*/
function fixture( t ) {
	const sent = [];
	const f = uiFixture( message => {
		if ( message.kind === "gameplay" ) sent.push( message.command );
	} );
	f.now = 1000;
	f.sent = sent;
	t.after( () => f.dispose() );
	return f;
}

/*
================
listing

One academy on the matching board.
================
*/
function listing( id, name, level ) {
	return { id, kind: 0, detail: "", level, model: MEMBER_MODEL, name, students: 0, grade: 1, graduates: 0 };
}

/*
================
academyBoard

The Academy Matching window open on three listed academies.
================
*/
function academyBoard( t ) {
	const f = fixture( t );
	f.state.gameplay.academy = {
		...academyBootstrap( { academyMember: false } ),
		pages: 1,
		rows: [ listing( 1, "Alpha", 30 ), listing( 2, "Beta", 50 ), listing( 3, "Gamma", 40 ) ]
	};
	settle( f );
	f.ui.event( { kind: "activate", id: "open-window:Academy Matching" } );
	return f;
}

/*
================
academyRows

The academy ids the board shows, in the order it shows them.
================
*/
function academyRows( controls ) {
	return controls.filter( control => control.id.startsWith( ACADEMY_ROW_PREFIX ) )
		.map( control => Number( control.id.slice( ACADEMY_ROW_PREFIX.length ) ) );
}

/*
================
member
================
*/
function member( id, name ) {
	return {
		id,
		name,
		grade: 2,
		level: 40,
		permissions: 31,
		grant: "",
		donated: 0,
		model: MEMBER_MODEL,
		role: 0,
		offline: 0
	};
}

/*
================
guildWindow

The Guild window open on a guild longer than its member list.
================
*/
function guildWindow( t ) {
	const f = fixture( t );
	const others = Array.from( { length: GUILD_MEMBERS }, ( _, i ) => member( FIRST_OTHER_MEMBER + i, "Member" + i ) );
	f.state.gameplay.social = {
		...emptySocial( "Player" ),
		self: SELF,
		guild: {
			id: 9,
			name: "Holders",
			level: 3,
			gp: 0,
			subject: "",
			contents: "",
			crest: 0,
			members: [ member( SELF, "Player" ), ...others ]
		}
	};
	settle( f );
	f.ui.event( { kind: "activate", id: "open-window:Guild" } );
	return f;
}

/*
================
guildRows
================
*/
function guildRows( controls ) {
	return controls.filter( control => control.id.startsWith( GUILD_MEMBER_PREFIX ) ).map( control => control.id );
}

test("the World HUD's Academy button opens the Academy window", t => {
	const f = fixture( t );
	f.state.gameplay.academy = academyBootstrap( { academyMember: false } );
	f.state.gameplay.progression = { level: ACADEMY_LEVEL };
	const controls = settle( f );
	assert.ok( controls.some( control => control.id === "academy-open" ), "the button is offered" );
	f.ui.event( { kind: "activate", id: "academy-open" } );
	settle( f );
	assert.equal( f.ui.stats().panel, "Academy" );
});

test("Academy search shows only the academies whose name matches", t => {
	const f = academyBoard( t );
	assert.deepEqual( academyRows( settle( f ) ).sort(), [ 1, 2, 3 ], "every academy before a search" );
	const typed = "be";
	f.ui.event( {
		kind: "edit",
		id: "academy-name",
		value: typed,
		start: typed.length,
		end: typed.length,
		composing: false
	} );
	settle( f );
	assert.deepEqual( academyRows( settle( f ) ).sort(), [ 1, 2, 3 ], "typing alone does not filter" );
	f.ui.event( { kind: "activate", id: "academy-search" } );
	assert.deepEqual( academyRows( settle( f ) ), [ 2 ] );
});

test("an Academy sort header sorts ascending, then descending on a second click", t => {
	const f = academyBoard( t );
	settle( f );
	f.ui.event( { kind: "activate", id: "academy-sort:LEVEL_BTN" } );
	assert.deepEqual( academyRows( settle( f ) ), [ 1, 3, 2 ], "levels 30, 40, 50" );
	f.ui.event( { kind: "activate", id: "academy-sort:LEVEL_BTN" } );
	assert.deepEqual( academyRows( settle( f ) ), [ 2, 3, 1 ], "levels 50, 40, 30" );
});

test("the wheel over the Guild window scrolls its member list", t => {
	const f = guildWindow( t );
	const before = guildRows( settle( f ) );
	assert.ok( before.length > 0 && before.length < GUILD_MEMBERS, "the list shows part of the guild" );
	const first = f.last.controls.find( control => control.id === before[0] );
	const [x, y, w, h] = first.rect;
	f.ui.event( { kind: "scroll", x: Math.round( x + w / 2 ), y: Math.round( y + h / 2 ), delta: WHEEL_DOWN } );
	const after = guildRows( settle( f ) );
	assert.notDeepEqual( after, before, "a wheel turn moves the list" );
});
