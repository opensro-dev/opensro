/*
===========================================================================

guild-war.test.mjs - native war packets, dialog transitions and clocks

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { emptySocial, socialPacket, socialRequest } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { guildSelf } = await import( "../../src/engine/foundation/gameplay/social-roster.ts" );
const { packWarPeriod, advanceGuildWarClock, WAR_UNLIMITED } = await import(
	"../../src/engine/foundation/gameplay/guild-war.ts"
);
const { createGuildWarHud } = await import( "../../src/engine/runtime/ui/hud/guild-war-hud.ts" );

/*
================
writer
================
*/
function writer() {
	const bytes = [];
	return {
		u8( value ) {
			bytes.push( value );
			return this;
		},
		u32( value ) {
			bytes.push( value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24 );
			return this;
		},
		str( value ) {
			const raw = new TextEncoder().encode( value );
			bytes.push( raw.length & 255, raw.length >>> 8, ...raw );
			return this;
		},
		frame( opcode ) {
			return { opcode, payload: Uint8Array.from( bytes ) };
		}
	};
}

/*
================
masterState
================
*/
function masterState() {
	return {
		...emptySocial( "Alice" ),
		self: 10,
		guild: {
			id: 7,
			name: "Red",
			level: 2,
			gp: 0,
			subject: "",
			contents: "",
			crest: 0,
			members: [ {
				id: 10,
				name: "Alice",
				grade: 0,
				level: 1,
				donated: 0,
				permissions: 0xffffffff,
				grant: "",
				model: 1907,
				role: 0,
				offline: 0
			} ]
		}
	};
}

/*
================
warRow
================
*/
function warRow( w ) {
	return w.u32( 77 ).u32( 90 ).u8( 2 ).u32( 800 ).u32( 7 ).u32( 8 ).u32( 100 ).u32( 25 ).str( "Blue" );
}

test("declaration and surrender use the native opcodes and exact terms", () => {
	const state = masterState(),
		terms = { name: "Blue", mode: 0, period: packWarPeriod( 1, 2, 3 ), scoreIndex: 2, stake: 400 };
	const request = socialRequest( state, { kind: "guild-war-declare", terms } );
	assert.deepEqual(
		request,
		writer().str( "Blue" ).u8( 0 ).u32( 1 << 10 | 2 << 15 | 30 << 20 ).u8( 2 ).u32( 400 ).frame( 0x771b )
	);
	const active = defined( socialPacket( state, warRow( writer().u8( 0x19 ) ).frame( 0x3b29 ) ) );
	assert.deepEqual(
		socialRequest( active, { kind: "guild-war-surrender", id: 77 } ),
		writer().u32( 77 ).frame( 0x7465 )
	);
	assert.throws( () => socialRequest( state, { kind: "guild-war-surrender", id: 77 } ) );
	assert.throws( () => socialRequest( state, { kind: "guild-war-declare", terms: { ...terms, stake: 500000001 } } ) );
});

test("kind ten decodes all proposal fields and uses the shared consent owner", () => {
	const incoming = writer().u8( 10 ).u32( 123 ).str( "Blue" ).u8( 0 ).u32( WAR_UNLIMITED ).u8( 7 ).u32( 400 ).frame(
		0x3393
	);
	const next = defined( socialPacket( masterState(), incoming ) );
	assert.deepEqual( next.invitation?.war, {
		name: "Blue",
		mode: 0,
		period: WAR_UNLIMITED,
		scoreIndex: 7,
		stake: 400
	} );
	assert.deepEqual( [ ...socialRequest( next, { kind: "social-consent", accept: true } ).payload ], [ 1, 1 ] );
	assert.deepEqual( [ ...socialRequest( next, { kind: "social-consent", accept: false } ).payload ], [ 2, 0x16 ] );
});

test("entry merges native rows and score receipts update the existing member owner", () => {
	let state = defined( socialPacket( masterState(), warRow( writer().u8( 1 ) ).frame( 0x32bb ), { now: 1000 } ) );
	assert.equal( state.wars?.[0]?.localScore, 100 );
	state = defined(
		socialPacket(
			state,
			writer().u8( 0x1d ).u8( 1 ).u32( 77 ).u32( 251 ).u32( 10 ).str( "" ).str( "Bob" ).frame( 0x3b29 )
		)
	);
	assert.equal( state.wars?.[0]?.localScore, 351 );
	assert.equal( state.guild?.members[0]?.warScore, 251 );
	assert.equal( state.guild?.members[0]?.warKills, 1 );
	state = defined( socialPacket( masterState(), writer().u8( 0 ).frame( 0x32bb ) ) );
	assert.deepEqual( state.wars, [] );
});

test("surrender countdown preserves hostility until the end receipt", () => {
	let state = defined( socialPacket( masterState(), warRow( writer().u8( 1 ) ).frame( 0x32bb ), { now: 1000 } ) );
	state = defined( socialPacket( state, writer().u8( 0x1b ).u32( 77 ).frame( 0x3b29 ), { now: 1000 } ) );
	assert.equal( state.notice?.value, 60 );
	assert.equal( state.warResult?.key, "UIIT_CTL_GUILDWAR_ENDCOUNT" );
	assert.equal( advanceGuildWarClock( state, 1999 ), state );
	state = advanceGuildWarClock( state, 2000 );
	assert.equal( state.notice?.value, 59 );
	assert.equal( state.wars?.length, 1 );
	state = defined( socialPacket( state, writer().u8( 0x1c ).u32( 77 ).u32( 7 ).frame( 0x3b29 ), { now: 2000 } ) );
	assert.equal( state.warResult?.key, "UIIT_MSG_GUILDWAR_WINERGUILD" );
	assert.deepEqual( state.wars, [] );
	assert.equal( state.warCountdown, undefined );
});

test("native duration controls synchronize unlimited and finite selections", () => {
	const hud = createGuildWarHud(), social = masterState();
	hud.command( "war-declare", social );
	assert.equal( hud.state().draft.scoreIndex, 2 );
	assert.equal( hud.state().draft.days, 1 );
	hud.command( "war-combo:24", social );
	hud.command( "war-choice:31", social );
	assert.equal( hud.state().terms.period, WAR_UNLIMITED );
	assert.deepEqual( [ hud.state().draft.days, hud.state().draft.hours, hud.state().draft.minutes ], [ 31, 24, 6 ] );
	hud.command( "war-combo:25", social );
	hud.command( "war-choice:2", social );
	assert.deepEqual( [ hud.state().draft.days, hud.state().draft.hours, hud.state().draft.minutes ], [ 0, 2, 0 ] );
	hud.type( "war-name", "Blue", 1000 );
	hud.command( "war-confirm", social );
	assert.equal( hud.state().mode, "confirm" );
	assert.equal( hud.command( "war-confirm", social )?.kind, "guild-war-declare" );
	assert.equal( hud.state().mode, "closed" );
});

test("money input uses carried gold and losing master status retires the modal", () => {
	const hud = createGuildWarHud(), social = masterState();
	hud.command( "war-declare", social );
	hud.command( "war-money-open", social );
	hud.type( "war-money", "1200", 900 );
	hud.command( "war-money-ok", social );
	assert.equal( hud.state().draft.stake, 900 );
	// The mastership passes on: the local member's grade is no longer 0.
	hud.reconcile( { ...social, guild: { ...social.guild, members: [ { ...social.guild.members[0], grade: 1 } ] } } );
	assert.equal( hud.state().mode, "closed" );
	assert.equal( hud.state().money, null );
});

test("a guild master outside any party is still the master", () => {
	// social.self is the PARTY id (0 outside a party); the guild finds the
	// local player by name, or a lone master could manage nothing.
	const social = { ...masterState(), self: 0 }, hud = createGuildWarHud();
	assert.equal( guildSelf( social )?.name, "Alice" );
	hud.command( "war-declare", social );
	hud.reconcile( social );
	assert.notEqual( hud.state().mode, "closed" );
	assert.equal( guildSelf( { ...social, localName: "Bob" } ), undefined );
});

test("contribution headers use native fixed ordering and dense ranks", () => {
	const hud = createGuildWarHud(), base = masterState();
	const members = [ { ...base.guild.members[0], id: 30, name: "Zed", warScore: 100 }, {
		...base.guild.members[0],
		id: 10,
		name: "Ada",
		warScore: 100
	}, { ...base.guild.members[0], id: 20, name: "Bob", warScore: 0 } ];
	assert.deepEqual( hud.members( members ).map( m => [ m.id, m.rank ] ), [ [ 10, 1 ], [ 20, 2 ], [ 30, 1 ] ] );
	hud.command( "war-contribution-sort:61", base );
	assert.deepEqual( hud.members( members ).map( m => m.id ), [ 10, 30, 20 ] );
	hud.command( "war-contribution-sort:60", base );
	assert.deepEqual( hud.members( members ).map( m => m.name ), [ "Ada", "Bob", "Zed" ] );
	hud.command( "war-contribution-sort:60", base );
	assert.deepEqual( hud.members( members ).map( m => m.name ), [ "Ada", "Bob", "Zed" ] );
});

test("war results survive panel changes without replaying after dismissal", () => {
	const hud = createGuildWarHud(), social = masterState();
	const ended = { ...social, warResult: { key: "UIIT_MSG_GUILDWAR_WINERGUILD", names: [ "Red" ], sequence: 1 } };
	hud.reconcile( ended );
	hud.reset();
	assert.equal( hud.state().result?.sequence, 1 );
	hud.command( "war-result-close", ended );
	hud.reset();
	hud.reconcile( ended );
	assert.equal( hud.state().result, undefined );
	hud.reset( true );
	hud.reconcile( ended );
	assert.equal( hud.state().result?.sequence, 1 );
});

test("proposal timeouts distinguish the sender and recipient pending modes", () => {
	const frame = writer().u8( 0x32 ).u8( 2 ).str( "Blue" ).frame( 0x3b29 );
	assert.equal( socialPacket( masterState(), frame )?.notice, undefined );
	const source = { ...masterState(), warPending: /** @type {const} */ (1) };
	assert.equal( socialPacket( source, frame )?.notice?.key, "UIIT_MSG_GUILDWARERR_REQUISITION_TIME_OUT" );
	const proposal = writer().u8( 10 ).u32( 123 ).str( "Blue" ).u8( 0 ).u32( WAR_UNLIMITED ).u8( 7 ).u32( 400 ).frame(
		0x3393
	);
	const target = defined( socialPacket( masterState(), proposal ) );
	assert.equal( target.warPending, 2 );
	assert.equal( socialPacket( target, frame )?.invitation, null );
	assert.equal( socialPacket( source, writer().u8( 1 ).frame( 0xb71b ) )?.warPending, 0 );
});

test("a war kill raises the kill-news banner (61A500)", () => {
	const state = {
		...masterState(),
		wars: [ { id: 5, enemyId: 9, name: "Blue", type: 1, localScore: 0, enemyScore: 0, word38: 0, word3c: 0 } ]
	};
	// The wire names only the victim (the first slot rides empty; the
	// killer is resolved from the roster by jid, as 762040 -> 61A500).
	const killed = defined(
		socialPacket(
			state,
			writer().u8( 0x1d ).u8( 1 ).u32( 5 ).u32( 3 ).u32( 10 ).str( "" ).str( "Victim" ).frame( 0x3b29 )
		)
	);
	assert.equal( killed.notice?.key, "UIIT_MSG_GUILDWAR_KILLNEWS" );
	assert.equal( killed.notice?.notificationBanner, true );
	assert.equal( killed.notice?.bannerOnly, true );
	// 61A500 passes the victim name to the format twice (the belonging
	// slot, pushes at 0x61a710).
	assert.deepEqual( killed.notice?.arguments, [ "Alice", "Victim", "Victim" ] );
	assert.equal( killed.guild?.members[0]?.warKills, 1 );
	assert.equal( killed.guild?.members[0]?.warScore, 3 );
	const named = defined(
		socialPacket( state, writer().u8( 0x1d ).u8( 2 ).u32( 5 ).u32( 0 ).u32( 10 ).str( "Victim" ).frame( 0x3b29 ) )
	);
	assert.deepEqual( named.notice?.arguments, [ "Alice", "Victim", "Victim" ] );
});

/*
================
twoWars

A guild master at war with guilds 77 and 88, the surrender question open for 77.
================
*/
function twoWars() {
	const war = id => ({
		id,
		enemyId: id,
		name: "Enemy" + id,
		type: 0,
		localScore: 0,
		enemyScore: 0,
		word38: 0,
		word3c: 0
	});
	const hud = createGuildWarHud(), social = { ...masterState(), wars: [ war( 77 ), war( 88 ) ] };
	hud.command( "war-select:77", social );
	hud.command( "war-surrender", social );
	assert.deepEqual( [ hud.state().mode, hud.state().enemy ], [ "surrender", "Enemy77" ] );
	return { hud, social };
}

test("the surrender answer ends the war the question named, whatever the list selects since", () => {
	const { hud, social } = twoWars();
	hud.command( "war-select:88", social );
	hud.reconcile( social );
	assert.deepEqual( [ hud.state().selected, hud.state().enemy ], [ 88, "Enemy77" ] );
	assert.deepEqual( hud.command( "war-confirm", social ), { kind: "guild-war-surrender", id: 77 } );
	assert.equal( hud.state().mode, "closed" );
});

test("the surrender question closes when its war is ending or gone, and only then", () => {
	// 0x3B29: 0x1B begins the war's 60-second countdown, 0x1C ends it.
	const countdown = writer().u8( 0x1b ).u32( 77 ), end = writer().u8( 0x1c ).u32( 77 ).u32( 7 );
	for ( const receipt of [ countdown, end ] ) {
		const { hud, social } = twoWars();
		hud.command( "war-select:88", social );
		hud.reconcile( defined( socialPacket( social, receipt.frame( 0x3b29 ), { now: 1000 } ) ) );
		assert.equal( hud.state().mode, "closed" );
	}
	const { hud, social } = twoWars();
	hud.command( "war-select:88", social );
	hud.reconcile( { ...social, wars: social.wars.filter( row => row.id !== 88 ) } );
	assert.deepEqual( [ hud.state().mode, hud.state().selected ], [ "surrender", 0 ] );
});

test("an answer to a war that ended since the last frame sends nothing", () => {
	const { hud, social } = twoWars();
	const wars = social.wars.map( row => ({ ...row, ending: true }) );
	assert.equal( hud.command( "war-confirm", { ...social, wars } ), null );
	assert.equal( hud.state().mode, "closed" );
});

test("losing the mastership answers no surrender question and closes it", () => {
	const { hud, social } = twoWars();
	const passed = { ...social, guild: { ...social.guild, members: [ { ...social.guild.members[0], grade: 1 } ] } };
	assert.equal( hud.command( "war-confirm", passed ), null );
	hud.reconcile( passed );
	assert.equal( hud.state().mode, "closed" );
});
