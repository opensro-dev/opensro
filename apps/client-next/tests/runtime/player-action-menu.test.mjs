/*
===========================================================================

player-action-menu.test.mjs - the clicked player's menu, gated per entry

Port-only, not native (#3924). The pure half decides which entries a
target shows (the server's own ranges: exchange under 320, party invite
at most 600) and whether a press was a click or a drag; the fixture half
drives the real UI: the Experimental row opens the default interface's
menu on the player-menu pick, each entry sends the command its existing
native path sends, and with the row off the pick does nothing.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const {
	playerActionDistance,
	playerActionEntries,
	playerActionMenuRect,
	createPlayerActionPress,
	PLAYER_ACTION_MENU_WIDTH
} = await import( "../../src/engine/foundation/ui/player-action-menu.ts" );
const { unknownPartyMember } = await import( "../../src/engine/foundation/gameplay/party-member.ts" );

const NEAR = { isPlayer: true, isSelf: false, alive: true, distance: 100, inMyParty: false, isFriend: false };

test("only another living player is ever offered a menu", () => {
	assert.deepEqual( playerActionEntries( { ...NEAR, isPlayer: false } ), [] );
	assert.deepEqual( playerActionEntries( { ...NEAR, isSelf: true } ), [] );
	assert.deepEqual( playerActionEntries( { ...NEAR, alive: false } ), [] );
	assert.deepEqual( playerActionEntries( NEAR ), [ "whisper", "exchange", "party", "friend", "trace" ] );
});

test("the distance to a player is measured across a region border", () => {
	const local = { regionId: 0x5a5f, x: 1900, y: 40, z: 5 };
	assert.equal( playerActionDistance( local, { regionId: 0x5a60, x: 10, y: 0, z: 5 } ), 50 );
	assert.equal( playerActionDistance( local, { regionId: 0x5a5f, x: 1870, y: 0, z: 5 } ), 50 );
});

test("exchange and party invite follow the server's own ranges", () => {
	// Exchange: strictly under 320 (action/exchange.go's exchangeReach).
	assert.ok( !playerActionEntries( { ...NEAR, distance: 320 } ).includes( "exchange" ) );
	assert.ok( playerActionEntries( { ...NEAR, distance: 319 } ).includes( "exchange" ) );
	// Party invite: at most 600 (social/party register.go's playerHitRange).
	assert.ok( playerActionEntries( { ...NEAR, distance: 600 } ).includes( "party" ) );
	assert.ok( !playerActionEntries( { ...NEAR, distance: 601 } ).includes( "party" ) );
	// Whisper, friend and trace reach any living player.
	assert.deepEqual(
		playerActionEntries( { ...NEAR, distance: 5000 } ),
		[ "whisper", "friend", "trace" ]
	);
});

test("a party member needs no invite and a friend no second request", () => {
	assert.ok( !playerActionEntries( { ...NEAR, inMyParty: true } ).includes( "party" ) );
	assert.ok( playerActionEntries( { ...NEAR, inMyParty: true } ).includes( "exchange" ) );
	assert.ok( !playerActionEntries( { ...NEAR, isFriend: true } ).includes( "friend" ) );
	assert.ok( playerActionEntries( { ...NEAR, isFriend: true } ).includes( "trace" ) );
});

test("the plate stays on screen and grows one row per entry", () => {
	const one = playerActionMenuRect( 10, 10, 1, 1600, 900 );
	assert.deepEqual( [ one[0], one[1], one[2] ], [ 10, 10, PLAYER_ACTION_MENU_WIDTH ] );
	const five = playerActionMenuRect( 10, 10, 5, 1600, 900 );
	assert.equal( five[3] - one[3], 4 * 24 );
	const corner = playerActionMenuRect( 1599, 899, 5, 1600, 900 );
	assert.equal( corner[0] + corner[2], 1600 );
	assert.equal( corner[1] + corner[3], 900 );
});

test("a drag never opens the menu; a stationary press does", () => {
	const press = createPlayerActionPress();
	assert.equal( press.release( 100, 100 ), false, "a release with no press is nothing" );
	press.down( 100, 100 );
	assert.equal( press.release( 102, 101 ), true, "a press released inside the slop is a click" );
	press.down( 100, 100 );
	press.move( 130, 100 );
	assert.equal( press.release( 100, 100 ), false, "returning to the start does not restore a click" );
	press.down( 100, 100 );
	assert.equal( press.release( 140, 100 ), false, "release displacement also cancels" );
	press.down( 100, 100 );
	press.cancel();
	assert.equal( press.release( 100, 100 ), false, "a cancelled press stays cancelled" );
});

/*
================
fixture

The world the UI tests act on: the local player (gid 1) at the origin
and Alice (gid 2), selected, wherever the test puts her.
================
*/
function fixture( commands, aliceAt = 0 ) {
	const f = uiFixture( command => commands.push( command ) );
	f.state.entities.push( { ...f.state.entities[0], gid: 2, name: "Alice", x: aliceAt } );
	f.state.gameplay.target = 2;
	return f;
}

/*
================
settle

Step the UI until its controls settle, keeping the last semantics.
================
*/
function settle( f, from = 1000 ) {
	let semantics = null;
	for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, from + i * 50 ) ?? semantics;
	return semantics;
}

/*
================
menuIds

The menu's entry control ids a step published, in published order.
================
*/
function menuIds( semantics ) {
	return (semantics?.controls ?? []).map( c => c.id ).filter( id => id.startsWith( "target-menu:" ) );
}

test("the row opens the default interface's menu and every entry sends its native command", () => {
	/** @type {any[]} */
	const commands = [];
	const f = fixture( commands );
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { playerMenuOnClick: true } }) );
		settle( f );
		commands.length = 0;
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		const shown = settle( f, 5000 );
		assert.deepEqual( menuIds( shown ), [
			"target-menu:whisper",
			"target-menu:exchange",
			"target-menu:party",
			"target-menu:friend",
			"target-menu:trace"
		] );
		// The opening pick still selects, as the later interface's does.
		assert.ok(
			commands.some( c => c.kind === "gameplay" && c.command.kind === "select" && c.command.gid === 2 )
		);
		/** @type {[string, ( entry: any ) => boolean][]} */
		const sends = [
			[ "target-menu:party", c => c.command.kind === "party-invite" && c.command.gid === 2 ],
			[ "target-menu:exchange", c => c.command.kind === "action-command" && c.command.id === 1006 ],
			[ "target-menu:trace", c => c.command.kind === "action-command" && c.command.id === 1003 ],
			[ "target-menu:friend", c => c.command.kind === "friend-request" && c.command.name === "Alice" ]
		];
		for ( const [id, matches] of sends ) {
			f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
			settle( f, 9000 );
			commands.length = 0;
			f.ui.event( { kind: "activate", id } );
			assert.ok(
				commands.some( c => c.kind === "gameplay" && matches( c ) ),
				id + " sends its native command: " + JSON.stringify( commands )
			);
			assert.deepEqual( menuIds( settle( f, 13000 ) ), [], id + " closes the menu behind it" );
		}
		// Whisper sends its name to the chat, not the wire, and closes too.
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		settle( f, 17000 );
		f.ui.event( { kind: "activate", id: "target-menu:whisper" } );
		assert.deepEqual( menuIds( settle( f, 21000 ) ), [] );
	} finally {
		f.dispose();
	}
});

test("a far player loses the ranged entries; a party member and a friend lose theirs", () => {
	/** @type {any[]} */
	const commands = [];
	const f = fixture( commands, 700 );
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { playerMenuOnClick: true } }) );
		settle( f );
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		assert.deepEqual(
			menuIds( settle( f, 5000 ) ),
			[ "target-menu:whisper", "target-menu:friend", "target-menu:trace" ],
			"700 away: no exchange, no party invite"
		);
		// Gated-out entries send nothing even if their id is activated.
		commands.length = 0;
		f.ui.event( { kind: "activate", id: "target-menu:exchange" } );
		assert.ok( !commands.some( c => c.kind === "gameplay" && c.command.kind === "action-command" ) );
	} finally {
		f.dispose();
	}

	const g = fixture( commands );
	try {
		g.state.gameplay.social = {
			localName: "Player",
			self: 1,
			leader: 1,
			options: 0,
			members: [ { ...unknownPartyMember( 2 ), name: "Alice" } ],
			guild: null,
			invitation: null,
			error: null
		};
		g.state.gameplay.friends = {
			rows: [ { jid: 9, name: "Alice", modelRefId: 0, online: true } ],
			prompt: null,
			pending: false,
			conclusion: null
		};
		g.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { playerMenuOnClick: true } }) );
		settle( g );
		g.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		assert.deepEqual(
			menuIds( settle( g, 5000 ) ),
			[ "target-menu:whisper", "target-menu:exchange", "target-menu:trace" ]
		);
	} finally {
		g.dispose();
	}
});

test("with the row off the pick opens nothing in the default interface", () => {
	/** @type {any[]} */
	const commands = [];
	const f = fixture( commands );
	try {
		settle( f );
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		assert.deepEqual( menuIds( settle( f, 5000 ) ), [] );
		assert.ok(
			!commands.some( c => c.kind === "gameplay" && c.command.kind === "select" ),
			"the pick is not even selected for a menu that cannot open"
		);
	} finally {
		f.dispose();
	}
});
