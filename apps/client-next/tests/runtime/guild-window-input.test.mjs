/*
===========================================================================

guild-window-input.test.mjs - the wheel over the guild window, and its text

Each list of the guild window takes the wheel while the pointer is on it,
and the wheel elsewhere is not the window's. Long titles and positions stay
in their rows, and the phone layout names every command.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { defined } from "../helpers/defined.mjs";
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const DESKTOP = /** @type {const} */ ([ 1280, 720 ]), PHONE = /** @type {const} */ ([ 375, 667 ]);
const INFO_TAB = 0, WAR_TAB = 2, FRIENDS_TAB = 3, LETTERS_TAB = 5;
const ROW_PITCH = 23;
const CHAT_LINES = 20;
// Two lines of the interface font are this tall at most, inside one row.
const LINE_SLACK = 2;
const POSITIONS = [ 1, 2, 4, 8, 16, 32 ];
const NAME_X = [ 52, 160 ];

/*
================
guildWindow

The guild window over a guild of 18, with 14 friends, 20 letters and 12 wars.
================
*/
function guildWindow( t, size, preferences = {} ) {
	const [width, height] = size;
	const f = uiFixture();
	t.after( () => f.dispose() );
	let now = 0;
	const step = ( count = 4 ) => {
		for ( let i = 0; i < count; i++ ) f.ui.step( f.state, now += 100 );
	};
	const press = id => {
		f.ui.event( { kind: "activate", id } );
		step();
	};
	const control = id => defined( f.presented() ).controls.find( c => c.id === id );
	const ids = prefix =>
		defined( f.presented() ).controls.filter( c => c.id.startsWith( prefix ) ).map( c =>
			c.id.slice( prefix.length )
		);
	const wheel = ( x, y, delta = 1 ) => {
		f.ui.event( { kind: "scroll", x, y, delta } );
		step();
	};
	const wheelOver = ( id, delta = 1 ) => {
		const rect = defined( control( id ) ).rect;
		wheel( rect[0] + 5, rect[1] + 5, delta );
	};
	Object.assign( f.state, { width, height } );
	step();
	press( "mall-notice-close" );
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, ...preferences } } );
	const each = ( length, make ) => Array.from( { length }, ( _, i ) => make( i ) );
	const pad = i => String( i ).padStart( 2, "0" );
	Object.assign( f.state.gameplay, {
		chat: {
			lines: each(
				CHAT_LINES,
				i => ({ channel: "all", name: "P", gid: 1, text: "WHEEL" + pad( i + 1 ), outgoing: false })
			)
		},
		friends: { rows: each( 14, i => ({ jid: i + 1, name: "Friend" + pad( i ), modelRefId: 1907, online: true }) ) },
		letters: {
			rows: each(
				20,
				i => ({ id: i + 1, sender: "S" + pad( i ), modelRefId: 1907, received: i, read: false, body: null })
			)
		},
		social: {
			...emptySocial( "Member00" ),
			wars: each( 12, i => ({
				id: i + 1,
				enemyId: i + 1,
				name: "Foe" + pad( i ),
				type: 1,
				localScore: 0,
				enemyScore: 0,
				word38: 0,
				word3c: 0
			}) ),
			guild: {
				id: 7,
				name: "Holders",
				level: 5,
				gp: 1,
				subject: "Subject",
				contents: "Contents",
				crest: 0,
				members: each( 18, i => ({
					id: i + 1,
					name: "Member" + pad( i ),
					grade: i ? 10 : 0,
					level: 40,
					permissions: 31,
					donated: 0,
					grant: "",
					model: 1907,
					role: POSITIONS[i % POSITIONS.length],
					offline: 0
				}) )
			}
		}
	} );
	step();
	press( "open-window:Guild" );
	return { f, press, control, ids, wheel, wheelOver };
}

for ( const flexibleGameWindows of [ false, true ] ) {
	const windows = flexibleGameWindows ? "movable" : "fixed";
	test(`the wheel moves the list it stands on, with ${windows} windows`, t => {
		const { press, ids, wheelOver } = guildWindow( t, DESKTOP, { flexibleGameWindows } );
		wheelOver( "guild-list" );
		assert.equal( ids( "social-member:" )[0], "2" );
		press( "guild-tab:" + FRIENDS_TAB );
		assert.equal( ids( "friend-row:" )[0], "1" );
		wheelOver( "friend-list" );
		assert.equal( ids( "friend-row:" )[0], "2" );
		press( "guild-tab:" + LETTERS_TAB );
		const letters = ids( "letter-row:" );
		wheelOver( "letter-list" );
		assert.equal( ids( "letter-row:" )[0], letters[1] );
		press( "guild-tab:" + WAR_TAB );
		const wars = ids( "war-select:" );
		wheelOver( "war-select:" + wars[0] );
		assert.equal( ids( "war-select:" )[0], wars[1] );
	});
}

test("the wheel away from the window leaves its list alone", t => {
	const { ids, wheel, wheelOver } = guildWindow( t, DESKTOP );
	wheel( 30, 400 );
	assert.equal( ids( "social-member:" )[0], "1" );
	wheelOver( "guild-tab:1" );
	assert.equal( ids( "social-member:" )[0], "2", "anywhere on the window counts" );
});

test("the wheel on the friend tab beside the list moves neither list", t => {
	const { press, ids, wheelOver } = guildWindow( t, DESKTOP );
	press( "guild-tab:" + FRIENDS_TAB );
	wheelOver( "guild-tab:1" );
	assert.equal( ids( "friend-row:" )[0], "1" );
	press( "guild-tab:" + INFO_TAB );
	assert.equal( ids( "social-member:" )[0], "1" );
});

test("the wheel over the chat scrolls the chat beside the open window", t => {
	const { f, ids, wheel } = guildWindow( t, DESKTOP );
	const row = defined( defined( f.presented() ).controls.find( c => c.id.startsWith( "chat-line:" ) ) ).rect;
	assert.ok( f.hasText( "WHEEL20" ) && !f.hasText( "WHEEL01" ), "the newest line shows first" );
	for ( let i = 0; i < CHAT_LINES; i++ ) wheel( row[0] + row[2] / 2, row[1] + row[3] / 2, -1 );
	assert.ok( f.hasText( "WHEEL01" ) && !f.hasText( "WHEEL20" ), "the wheel reaches the oldest line" );
	assert.equal( ids( "social-member:" )[0], "1", "the member list stays" );
});

test("a turn back from past the end moves the friend list at once", t => {
	const { press, ids, wheelOver } = guildWindow( t, DESKTOP );
	press( "guild-tab:" + FRIENDS_TAB );
	for ( let i = 0; i < 8; i++ ) wheelOver( "friend-list" );
	assert.equal( ids( "friend-row:" )[0], "4", "the last page" );
	wheelOver( "friend-list", -1 );
	assert.equal( ids( "friend-row:" )[0], "3" );
});

test("the wheel over the open notice leaves the members behind it alone", t => {
	const { press, ids, wheelOver } = guildWindow( t, DESKTOP );
	press( "guild-notice-read" );
	assert.deepEqual( ids( "social-member:" ), [], "the notice covers the list" );
	wheelOver( "guild-notice-body" );
	press( "guild-notice-close" );
	assert.equal( ids( "social-member:" )[0], "1" );
});

test("rights left open on the guild tab do not take the war tab's wheel", t => {
	const { press, ids, wheelOver } = guildWindow( t, DESKTOP );
	press( "guild-dialog:authority" );
	press( "guild-tab:" + WAR_TAB );
	const wars = ids( "war-select:" );
	wheelOver( "war-select:" + wars[0] );
	assert.equal( ids( "war-select:" )[0], wars[1] );
});

test("every position stays inside its own row and column", t => {
	const { f, press, control } = guildWindow( t, DESKTOP );
	press( "guild-sort:126" );
	press( "guild-sort:126" );
	const quads = defined( f.scenes.at( -1 ) ).quads.filter( q => q.uv && q.texture?.includes( "font" ) );
	for ( const [i] of POSITIONS.entries() ) {
		const row = defined( control( "social-member:" + (i + 1) ) ).rect;
		const inside = quads.filter( q => {
			const middle = q.rect[1] + q.rect[3] / 2, x = q.rect[0] - row[0];
			return middle >= row[1] && middle < row[1] + ROW_PITCH && x >= NAME_X[0] - 40 && x < NAME_X[1];
		} );
		assert.ok( inside.length > 8, "row " + i + " has its words" );
		for ( const { rect } of inside ) {
			assert.ok(
				rect[0] >= row[0] + NAME_X[0] && rect[0] + rect[2] <= row[0] + NAME_X[1],
				"row " + i + " column"
			);
			assert.ok( rect[1] >= row[1] - LINE_SLACK, "row " + i + " top" );
			assert.ok( rect[1] + rect[3] <= row[1] + ROW_PITCH + LINE_SLACK, "row " + i + " bottom" );
		}
	}
});

test("the phone layout names every command", t => {
	const saved = globalThis.matchMedia;
	t.after( () => void (globalThis.matchMedia = saved) );
	globalThis.matchMedia = /** @type {any} */ (() => ({ matches: true, media: "(pointer: coarse)" }));
	const { control } = guildWindow( t, PHONE );
	assert.equal( control( "guild-dialog:donate" )?.label, "Guild point (GP)" );
	assert.equal( control( "guild-dialog:notice" )?.label, "Notice" );
	assert.equal( control( "guild-invite" )?.label, "Invite" );
});
