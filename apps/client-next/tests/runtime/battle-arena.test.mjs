/*
===========================================================================

battle-arena.test.mjs - the Battle Arena wire, lane, windows and switch

Port-only, not native to v1.150 (#3910, the shard's SRO_BATTLE_ARENA).
The foundation decodes the v1.188 server's 0x34D2 notices and builds the
0x74D3 requests (VSRO client 89F860/89C940/5848A5/703859); the worker
lane reads them only on a shard that runs the arena; the targeting owner surfaces
the manager's select-reply word; the hud and view carry the rule,
roster and result windows and the score and rank HUD. All pinned here without the renderer.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

async function load( path ) {
	return import( sourceFileUrl( "src/engine/" + path ).href );
}
const arena = await load( "foundation/gameplay/battle-arena.ts" );
const { createBattleArena } = await load(
	"runtime/simulation/worker/session/world/gameplay/battle-arena/battle-arena.ts"
);
const { createTargeting } = await load( "runtime/simulation/worker/session/world/gameplay/targeting/targeting.ts" );
const { npcTalkLayout } = await load( "foundation/ui/npc-talk.ts" );
const { createBattleArenaHud } = await load( "runtime/ui/hud/battle-arena-hud.ts" );
const {
	battleArenaView,
	battleArenaHudOps,
	battleArenaConfirmLine,
	battleArenaWindowSize,
	battleArenaRosterLastTop,
	battleArenaGuildMembers,
	battleArenaWindowOrigin,
	battleArenaGauge,
	fitButton
} = await load(
	"runtime/ui/hud/battle-arena-view.ts"
);
const { windowButtonFace, windowOpPictures } = await load( "foundation/ui/window-ops.ts" );
const { experimentalOptions, experimentalGameplay } = await load( "foundation/ui/experimental-options.ts" );

// A 6-pixel font for the views' text measure.
const fixedMeasure = value => value.length * 6;

/*
================
bytes

A little-endian payload from [width, value] pairs (1, 2 or 4 bytes) and
["name", text] length-prefixed names.
================
*/
function bytes( ...fields ) {
	const out = [];
	for ( const [width, value] of fields ) {
		if ( width === "name" ) {
			out.push( value.length & 0xff, value.length >> 8 );
			for ( const ch of value ) out.push( ch.charCodeAt( 0 ) );
			continue;
		}
		for ( let i = 0; i < width; i++ ) out.push( (value >>> (8 * i)) & 0xff );
	}
	return new Uint8Array( out );
}

const frame = payload => ({ opcode: arena.BATTLE_ARENA_NOTICE_OPCODE, payload });

test("a registration opening prints one [mode-rule] line per rule the mask opens", () => {
	const event = arena.decodeArenaNotice( bytes( [ 1, 2 ], [ 1, arena.ARENA_MODE_PARTY ], [ 2, 0x60 ] ) );
	assert.equal( event.kind, "notice" );
	const guidance = event.notices.filter( n => n.key === "UIIT_MGS_ARENA_JOIN_GUIDANCE_DISPLAY" );
	assert.deepEqual( guidance.map( n => n.localizedArguments ), [
		[ "UIIT_STT_ARENA_PARTY", "UIIT_STT_ARENA_SCORE" ],
		[ "UIIT_STT_ARENA_PARTY", "UIIT_STT_ARENA_FLAG" ]
	] );
	assert.ok( event.notices.some( n => n.key === "UIIT_MGS_ARENA_JOIN_GUIDANCE" ) );
	// The VSRO client's one notice-window line (89FC5F -> 777BF0), never a chat line.
	const notify = event.notices.find( n => n.key === "UIIT_MGS_ARENA_JOIN_GUIDANCE_DISPLAY_NOTIFY" );
	assert.equal( notify?.notificationBanner, true );
	assert.equal( notify?.bannerOnly, true );
	assert.ok( guidance.every( n => !n.notificationBanner ) );
});

test("the alarms add the entry conditions line, the period its guidance, and 0x10 prints nothing", () => {
	const alarm = arena.decodeArenaNotice( bytes( [ 1, 0x0d ], [ 1, 0 ], [ 2, 0x20 ] ) );
	assert.equal( alarm.notices[0].nativeType, 9 );
	assert.equal( alarm.notices[0].notificationBanner, true );
	assert.equal( alarm.notices[1].notificationBanner, undefined );
	assert.match( arena.battleArenaCopy( alarm.notices[1].key ), /on foot.*cape.*stall\./ );
	assert.deepEqual( alarm.notices.map( n => n.key ), [
		"UIIT_MGS_ARENA_START_ALARM",
		"UIIT_MSG_ARENA_GAME_ENTERD_ERORR"
	] );
	const period = arena.decodeArenaNotice( bytes( [ 1, 0x0f ], [ 1, 0 ], [ 2, 0x60 ] ) );
	assert.deepEqual( period.notices.map( n => n.key ), [
		"UIIT_MGS_ARENA_JOIN_ING2",
		"UIIT_MGS_ARENA_JOIN_ING2",
		"UIIT_MGS_ARENA_JOIN_GUIDANCE"
	] );
	assert.deepEqual( arena.decodeArenaNotice( bytes( [ 1, 0x10 ], [ 1, 0 ] ) ), { kind: "ignored" } );
});

test("the alarms carry their minutes and the result its figures", () => {
	assert.equal( arena.decodeArenaNotice( bytes( [ 1, 0x0d ], [ 1, 0 ], [ 2, 0x20 ] ) ).notices[0].value, 5 );
	const one = arena.decodeArenaNotice( bytes( [ 1, 0x0e ], [ 1, 0 ], [ 2, 0x20 ] ) ).notices[0];
	assert.equal( one.value, 1 );
	assert.equal( arena.battleArenaCopy( one.key ), "Battle Arena will begin in %d minute." );
	assert.equal( one.notificationBanner, true );
	assert.deepEqual( arena.decodeArenaNotice( bytes( [ 1, 9 ], [ 1, 48 ], [ 1, 1 ], [ 1, 5 ], [ 4, 7050 ] ) ), {
		kind: "result",
		arena: 48,
		outcome: arena.ARENA_OUTCOME_WIN,
		coins: 5,
		skillExp: 7050
	} );
	assert.throws(
		() => arena.decodeArenaNotice( bytes( [ 1, 9 ], [ 1, 48 ], [ 1, 4 ], [ 1, 5 ], [ 4, 0 ] ) ),
		/outcome/
	);
});

test("the 0xFF events: ack, refusals, points, team scores with ranks, flag lines", () => {
	const ack = arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0 ], [ 1, arena.ARENA_MODE_GUILD ], [ 1, 1 ] ) );
	assert.equal( ack.kind, "ack" );
	assert.equal( ack.registered, true );
	assert.equal( ack.notices[0].key, "UIIT_MGS_ARENA_JOIN_WINDOW_COMPLETION_DISPLAY" );
	const cancelled = arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0 ], [ 1, 0 ], [ 1, 2 ] ) );
	assert.equal( cancelled.registered, false );
	assert.equal( cancelled.notices[0].key, "UIIT_MGS_ARENA_CANCEL_DISPLAY" );
	// The server's 669480 refusals: level, closed, no party, no guild, job suit.
	for (
		const [sub, key] of [
			[ 5, "UIIT_MSG_FLAGWAR_GAME_JOIN_LEVEL_ERORR" ],
			[ 4, "UIIT_MGS_ARENA_CANT_PARTICIPATE_RIGHT_NOW" ],
			[ 0x0b, "UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION_PARTY" ],
			[ 0x0c, "UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION_GUILD" ],
			[ 0x0d, "UIIT_MGS_ARENA_CANT_PARTICIPATE_ENTRANCE_CONDITION" ]
		]
	) {
		assert.equal( arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, sub ] ) ).notices[0].key, key );
	}
	for (
		const [sub, expected] of /** @type {const} */ ([ [ 0x0e, /5 party members/ ], [ 0x0f, /10 guild members/ ] ])
	) {
		const refusal = arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, sub ] ) );
		assert.match( arena.battleArenaCopy( refusal.notices[0].key ), expected );
	}
	assert.equal( arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0x40 ], [ 4, 6 ] ) ).notices[0].value, 6 );
	const scores = arena.decodeArenaNotice(
		bytes( [ 1, 0xff ], [ 1, 0x41 ], [ 4, 30 ], [ 4, 12 ], [ 1, 2 ], [ 1, 0 ], [ "name", "Ana" ], [ 4, 18 ], [
			1,
			1
		], [
			"name",
			"Bo"
		], [ 4, 12 ] )
	);
	assert.deepEqual( scores, {
		kind: "scores",
		scoreA: 30,
		scoreB: 12,
		ranks: [ { team: 0, name: "Ana", points: 18 }, { team: 1, name: "Bo", points: 12 } ]
	} );
	const placed = arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0x84 ], [ 1, 1 ], [ "name", "Cy" ] ) );
	assert.deepEqual( placed.notices[0].localizedArguments, [ "UIIT_MGS_ARENA_FLAGWAR_BLUE", null ] );
	assert.deepEqual( placed.notices[0].arguments, [ "", "Cy" ] );
	// 0x20 (Occupy's counts) falls to 89C940's default and prints nothing.
	assert.equal( arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0x20 ], [ 1, 3 ], [ 1, 2 ] ) ).kind, "ignored" );
	assert.throws( () => arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0x40 ], [ 2, 6 ] ) ), /Truncated/ );
	assert.throws( () => arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 4 ], [ 1, 0 ] ) ), /length/ );
});

test("0x74D3: apply carries mode and rule, a guild apply its roster; cancel is one byte", () => {
	const apply = arena.arenaApplyRequest( { mode: arena.ARENA_MODE_RANDOM, rule: arena.ARENA_RULE_FLAG } );
	assert.equal( apply.opcode, 0x74d3 );
	assert.deepEqual( [ ...apply.payload ], [ 1, 0, 2 ] );
	const members = [ 11, 12, 13, 14, 15, 16, 17, 18, 19, 0x01020304 ];
	const guild = arena.arenaApplyRequest( { mode: arena.ARENA_MODE_GUILD, rule: arena.ARENA_RULE_SCORE, members } );
	assert.equal( guild.payload.length, 3 + 4 * members.length );
	assert.deepEqual( [ ...guild.payload.slice( -4 ) ], [ 4, 3, 2, 1 ] );
	// Any count up to sixteen goes out: the shard manager judges a short one.
	assert.equal( arena.arenaApplyRequest( { mode: 2, rule: 1, members: [ 1, 2, 3 ] } ).payload.length, 3 + 4 * 3 );
	const seventeen = Array.from( { length: 17 }, ( _, index ) => index + 1 );
	assert.throws( () => arena.arenaApplyRequest( { mode: 2, rule: 1, members: seventeen } ), /roster/ );
	assert.throws( () => arena.arenaApplyRequest( { mode: 0, rule: 1, members: [ 1 ] } ), /roster/ );
	assert.throws( () => arena.arenaApplyRequest( { mode: 0, rule: 0 } ), /rule/ );
	assert.deepEqual( [ ...arena.arenaCancelRequest().payload ], [ 2 ] );
});

test("the manager's word: cancel while registered, the open mode's row, none while closed", () => {
	assert.deepEqual( arena.arenaManagerRow( 0x8000 ), { kind: "cancel", label: "UIIT_STT_ARENA_NPC_CANCEL" } );
	assert.deepEqual( arena.arenaManagerRow( 0x20 | arena.ARENA_MODE_JOB ), {
		kind: "join",
		label: "UIIT_STT_ARENA_JOB",
		mode: arena.ARENA_MODE_JOB,
		mask: 0x20
	} );
	assert.equal( arena.arenaManagerRow( arena.ARENA_MODE_NONE ), null );
	assert.equal( arena.arenaManagerRow( arena.ARENA_MODE_RANDOM ), null );
});

// The worker clock a lane test reads frames at.
const NOW = 1000;

test("the lane reads nothing while the arena is off, and the arena while on", () => {
	const lane = createBattleArena();
	const open = frame( bytes( [ 1, 2 ], [ 1, 0 ], [ 2, 0x20 ] ) );
	assert.equal( lane.receive( open, NOW ), null );
	assert.equal( lane.current(), null );
	lane.setEnabled( true );
	assert.ok( lane.receive( open, NOW ).length > 0 );
	assert.deepEqual( lane.receive( frame( bytes( [ 1, 4 ], [ 1, 0 ], [ 1, 1 ] ) ), NOW ), [] );
	assert.equal( lane.current().match.started, false );
	assert.equal( lane.current().match.timerEndsAt, 0 );
	// The begin arms the timer plate with its play time (89FE64).
	lane.receive( frame( bytes( [ 1, 8 ], [ 4, 1200000 ] ) ), NOW );
	assert.equal( lane.current().match.timerEndsAt, NOW + 1200000 );
	// A match state re-arms it with end clock - now clock and keeps the
	// team score (it carries none, 89D0CC).
	lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 0xf0 ], [ 4, 50000 ], [ 4, 20000 ], [ 1, 0 ], [ 1, 1 ] ) ), NOW );
	assert.equal( lane.current().match.timerEndsAt, NOW + 30000 );
	lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 0x41 ], [ 4, 7 ], [ 4, 3 ], [ 1, 0 ] ) ), NOW );
	assert.deepEqual( [ lane.current().match.started, lane.current().match.scoreA, lane.current().match.scoreB ], [
		true,
		7,
		3
	] );
	// The end comes first; the result still shows the last team scores.
	lane.receive( frame( bytes( [ 1, 5 ], [ 1, 0 ] ) ), NOW );
	assert.equal( lane.current().match, null );
	lane.receive( frame( bytes( [ 1, 9 ], [ 1, 48 ], [ 1, 3 ], [ 1, 1 ], [ 4, 100 ] ) ), NOW );
	assert.equal( lane.current().result.outcome, arena.ARENA_OUTCOME_DRAW );
	assert.equal( lane.current().result.sequence, 1 );
	assert.deepEqual( [ lane.current().result.scoreA, lane.current().result.scoreB ], [ 7, 3 ] );
	assert.equal( lane.receive( { opcode: 0x3fc8, payload: new Uint8Array( 0 ) }, NOW ), null );
	lane.setEnabled( false );
	assert.equal( lane.current(), null );
	assert.equal( lane.receive( open, NOW ), null );
});

test("a manager's 13-byte grant surfaces its word; an 11-byte grant carries none", () => {
	const grant = word => {
		const p = new Uint8Array( word === undefined ? 11 : 13 );
		const view = new DataView( p.buffer );
		p[0] = 1;
		view.setUint32( 1, 900, true );
		view.setUint32( 6, 2, true );
		if ( word !== undefined ) view.setUint16( 11, word, true );
		return p;
	};
	const targeting = createTargeting( () => {}, () => ({ kind: "npc" }) );
	targeting.select( 900, 0, "npc" );
	assert.equal( targeting.receive( 0xb45a, grant( 0x8000 ) ), true );
	assert.equal( targeting.state().targetArenaManager, 0x8000 );
	assert.equal( targeting.state().targetCapabilities, 2 );
	targeting.release( 0 );
	targeting.receive( 0xb4b3, new Uint8Array( [ 1 ] ) );
	targeting.select( 900, 0, "npc" );
	assert.equal( targeting.receive( 0xb45a, grant() ), true );
	assert.equal( targeting.state().targetArenaManager, undefined );
});

test("the talk menu carries the manager's row after the service rows", () => {
	const layout = /** @type {any} */ ({
		GDR_NT_TALKBOX: { rect: [ 0, 0, 300, 400 ] },
		GDR_NPCTALK_SCROLL: { rect: [ 300, 0, 16, 400 ] }
	});
	const ids = battleArenaRow =>
		npcTalkLayout( {
			state: /** @type {any} */ ({ phase: "menu", gid: 7 }),
			layout,
			origin: [ 0, 0 ],
			copy: key => key,
			measure: () => 8,
			draw: () => [],
			size: () => undefined,
			hover: null,
			pressed: null,
			top: 0,
			battleArenaRow
		} ).controls.map( control => control.id );
	assert.ok( !ids( null ).includes( "npc-battle-arena-mode" ) );
	const rows = ids( { id: "npc-battle-arena-mode", label: "UIIT_STT_ARENA_RANDOMMATCH" } );
	assert.ok( rows.indexOf( "npc-battle-arena-mode" ) < rows.indexOf( "npc-talkend" ) );
});

test("the mode row opens the mode's explanation page; only its register row opens the window", () => {
	const layout = /** @type {any} */ ({
		GDR_NT_TALKBOX: { rect: [ 0, 0, 300, 400 ] },
		GDR_NPCTALK_SCROLL: { rect: [ 300, 0, 16, 400 ] }
	});
	const party = 0x20 | arena.ARENA_MODE_PARTY;
	const page = arena.arenaManagerPage( arena.ARENA_MODE_PARTY );
	assert.equal( page.prompt, "SN_NPC_BATTLE_ARENA_MANAGER_PARTY_BS" );
	assert.match( arena.battleArenaCopy( page.prompt ), /only the Party Leader may register/ );
	assert.match( arena.battleArenaCopy( arena.ARENA_MANAGER_GREETING ), /^Are you interested in the Arena, too\?/ );
	assert.deepEqual( page.rows, [ { id: "npc-battle-arena-join", label: "UIIT_STT_ARENA_NPC_JOIN" } ] );
	assert.throws( () => arena.arenaManagerPage( arena.ARENA_MODE_NONE ), /mode/ );
	const output = npcTalkLayout( {
		state: /** @type {any} */ ({ phase: "menu", gid: 7 }),
		layout,
		origin: [ 0, 0 ],
		copy: key => key,
		measure: () => 8,
		draw: () => [],
		size: () => undefined,
		hover: null,
		pressed: null,
		top: 0,
		canTalk: true,
		prompt: page.prompt,
		battleArenaRow: { id: "npc-battle-arena-mode", label: "UIIT_STT_ARENA_PARTY" },
		battleArenaPageRows: page.rows
	} );
	// The page replaces the menu: register first, the end row second.
	assert.deepEqual( output.controls.filter( c => !c.id.startsWith( "npc-scroll" ) ).map( c => c.id ), [
		"npc-battle-arena-join",
		"npc-talkend"
	] );
	const hud = createBattleArenaHud();
	assert.equal( hud.talkPage( 7, party ), null );
	hud.openTalkPage( 7, arena.ARENA_MODE_PARTY, 0x20 );
	assert.deepEqual( hud.talkPage( 7, party ), { gid: 7, mode: arena.ARENA_MODE_PARTY, mask: 0x20 } );
	// Another NPC, a registration that closed or one already made: the menu.
	assert.equal( hud.talkPage( 8, party ), null );
	assert.equal( hud.talkPage( 7, arena.ARENA_MODE_NONE ), null );
	assert.equal( hud.talkPage( 7, 0x8000 | party ), null );
	hud.closeTalkPage();
	assert.equal( hud.talkPage( 7, party ), null );
	// The page alone opens no window.
	assert.equal( hud.state().page, null );
});

test("the guild formation's Confirm counts nothing, the entry caps at sixteen, and the confirm sends the roster", () => {
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x60 );
	assert.equal( hud.state().page, "roster" );
	// Nine go on to the rules as sixteen do (VSRO 580C80).
	for ( let id = 1; id <= 9; id++ ) hud.toggleMember( id );
	assert.equal( hud.proceedFromRoster(), true );
	assert.equal( hud.state().page, "rule" );
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x60 );
	for ( let id = 1; id <= 20; id++ ) hud.toggleMember( id );
	assert.equal( hud.state().roster.size, arena.ARENA_GUILD_ROSTER_MAX );
	assert.equal( hud.proceedFromRoster(), true );
	assert.equal( hud.state().page, "rule" );
	assert.deepEqual( hud.state().rules, [ arena.ARENA_RULE_SCORE, arena.ARENA_RULE_FLAG ] );
	assert.equal( hud.confirm(), null );
	hud.selectRule( arena.ARENA_RULE_FLAG );
	hud.askConfirm();
	const apply = hud.confirm();
	assert.equal( apply.mode, arena.ARENA_MODE_GUILD );
	assert.equal( apply.rule, arena.ARENA_RULE_FLAG );
	assert.equal( apply.members.length, arena.ARENA_GUILD_ROSTER_MAX );
	assert.equal( hud.state().page, null );
	// The built request is one the server's 669690 reads whole.
	assert.equal( arena.arenaApplyRequest( apply ).payload.length, 3 + 4 * arena.ARENA_GUILD_ROSTER_MAX );
});

test("a result opens its window once; an armed match opens no panel page", () => {
	/** @param {unknown} match @param {unknown} [result] */
	const feed = ( match, result = null ) => ({ match, result, registeredMode: -1, revision: 1 });
	const score = { mode: 0, rule: arena.ARENA_RULE_SCORE, started: true, scoreA: 1, scoreB: 2, ranks: [] };
	const hud = createBattleArenaHud();
	hud.reconcile( feed( score ) );
	assert.equal( hud.state().page, null );
	const result = { arena: 48, outcome: 2, coins: 1, skillExp: 300, scoreA: 1, scoreB: 2, sequence: 1 };
	hud.reconcile( feed( null, result ) );
	assert.equal( hud.state().page, "result" );
	hud.dismissResult();
	hud.reconcile( feed( null, result ) );
	assert.equal( hud.state().page, null );
	hud.reconcile( null );
	assert.equal( hud.state().page, null );
});

test("leaving the arena session closes its result window", () => {
	const lane = createBattleArena();
	lane.setEnabled( true );
	const hud = createBattleArenaHud();
	lane.receive( frame( bytes( [ 1, 5 ], [ 1, 0 ] ) ), NOW );
	lane.receive( frame( bytes( [ 1, 9 ], [ 1, 48 ], [ 1, 2 ], [ 1, 1 ], [ 4, 100 ] ) ), NOW );
	hud.reconcile( lane.current() );
	assert.equal( hud.state().page, "result" );
	// The evacuation (or any teleport, relog or transfer) is a world entry.
	const revision = lane.current().revision;
	lane.leave();
	assert.equal( lane.current().result, null );
	assert.ok( lane.current().revision > revision );
	hud.reconcile( lane.current() );
	assert.equal( hud.state().page, null );
	// The next match's arrival opens no window on the last verdict.
	lane.receive( frame( bytes( [ 1, 4 ], [ 1, 0 ], [ 1, 1 ] ) ), NOW );
	lane.leave();
	hud.reconcile( lane.current() );
	assert.equal( hud.state().page, null );
	// A new result in the next match opens the window again.
	lane.receive( frame( bytes( [ 1, 9 ], [ 1, 48 ], [ 1, 1 ], [ 1, 5 ], [ 4, 100 ] ) ), NOW );
	hud.reconcile( lane.current() );
	assert.equal( hud.state().page, "result" );
});

test("the formation's arrows move the picked member in and out", () => {
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x20 );
	hud.pickMember( 7 );
	hud.movePick( false );
	assert.equal( hud.state().roster.size, 0 );
	hud.movePick( true );
	assert.deepEqual( [ ...hud.state().roster ], [ 7 ] );
	assert.deepEqual( hud.state().picks, [ null, null ] );
	hud.pickMember( 7 );
	hud.movePick( true );
	assert.deepEqual( [ ...hud.state().roster ], [ 7 ] );
	hud.movePick( false );
	assert.equal( hud.state().roster.size, 0 );
});

test("the formation lists every guild member, an offline one too", () => {
	const guild = {
		members: [ { id: 1, name: "On", level: 90, offline: 0 }, { id: 2, name: "Off", level: 40, offline: 1 } ]
	};
	assert.deepEqual( battleArenaGuildMembers( guild ), [ { id: 1, name: "On", level: 90 }, {
		id: 2,
		name: "Off",
		level: 40
	} ] );
	assert.deepEqual( battleArenaGuildMembers( null ), [] );
});

test("each formation list keeps its own selection, and the captions count as the window does", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const members = Array.from(
		{ length: 12 },
		( _, index ) => ({ id: index + 1, name: "M" + (index + 1), level: 90 })
	);
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x20 );
	for ( const id of [ 1, 2, 3 ] ) {
		hud.pickMember( id );
		hud.movePick( true );
	}
	// A pick on the right leaves the left one standing; both rows draw selected.
	hud.pickMember( 5 );
	hud.pickMember( 2 );
	assert.deepEqual( hud.state().picks, [ 5, 2 ] );
	const view = () =>
		battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members } );
	const selected = view().filter( op => op.kind === "button" && op.selected ).map( op => op.id );
	assert.deepEqual( selected, [ "battle-arena-member:5", "battle-arena-member:2" ] );
	// The left arrow moves the right pick back, the left pick stays.
	hud.movePick( false );
	assert.deepEqual( [ ...hud.state().roster ], [ 1, 3 ] );
	assert.deepEqual( hud.state().picks, [ 5, null ] );
	// 580DD0: the members outside of the whole list, then the entry of 16.
	const texts = view().filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "Guild member (10/12)" ), texts.join( "|" ) );
	assert.ok( texts.includes( "Arena participant (2/16)" ) );
});

/*
================
images

The picture paths of a list of ops, in order.
================
*/
function images( ops ) {
	return ops.filter( op => op.kind === "image" ).map( op => op.path.slice( op.path.lastIndexOf( "/" ) + 1 ) );
}

test("both formation lists scroll past their eight rows, the arrows stopping at either end", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const members = Array.from(
		{ length: 12 },
		( _, index ) => ({ id: index + 1, name: "M" + (index + 1), level: 90 })
	);
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x20 );
	const view = () =>
		battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members } );
	const shown = () =>
		view().filter( op => op.kind === "button" && op.id.startsWith( "battle-arena-member:" ) ).map( op =>
			Number( op.id.slice( 20 ) )
		);
	const buttons = view().filter( op => op.kind === "button" ).map( op => op.id );
	for ( const side of [ 0, 1 ] ) {
		assert.ok( buttons.includes( "battle-arena-roster-up:" + side ) );
		assert.ok( buttons.includes( "battle-arena-roster-down:" + side ) );
	}
	assert.deepEqual( shown(), [ 1, 2, 3, 4, 5, 6, 7, 8 ] );
	// Both lists keep their eight row bars, the empty entry list too (three
	// bar pieces a row).
	const rowBars = view().filter( op => op.kind === "image" && op.path.includes( "com_bar01" ) );
	assert.equal( rowBars.length, 2 * 8 * 3 );
	for ( let press = 0; press < 10; press++ ) hud.scrollRoster( 0, 1, battleArenaRosterLastTop( members.length ) );
	assert.deepEqual( shown(), [ 5, 6, 7, 8, 9, 10, 11, 12 ] );
	// The twelfth, scrolled into sight, is picked and moved into the entry.
	hud.pickMember( 12 );
	hud.movePick( true );
	assert.deepEqual( [ ...hud.state().roster ], [ 12 ] );
	assert.ok( shown().includes( 12 ) );
	hud.scrollRoster( 0, -1, battleArenaRosterLastTop( members.length - 1 ) );
	hud.scrollRoster( 0, -10, battleArenaRosterLastTop( members.length - 1 ) );
	assert.deepEqual( shown().slice( 0, 8 ), [ 1, 2, 3, 4, 5, 6, 7, 8 ] );
});

test("the rule and formation windows draw every scroll bar and header cap their layouts hold", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x60 );
	const pieces = () => {
		const ops = battleArenaView( {
			origin: [ 0, 0 ],
			state: hud.state(),
			copy,
			measure: fixedMeasure,
			members: []
		} );
		const rects = name =>
			ops.filter( op =>
				(op.kind === "image" || op.kind === "button") && (op.path ?? op.texture).endsWith( name )
			)
				.map( op => op.rect.slice( 0, 2 ).join( "," ) );
		return { tracks: rects( "com_scroll_bar.texture" ), caps: rects( "gil_shape.texture" ) };
	};
	// arena_guilduser_select: scrolls 6 and 7, caps 644 and 645.
	assert.deepEqual( pieces(), { tracks: [ "256,106", "575,107" ], caps: [ "257,70", "576,71" ] } );
	// arena_rule_select: scrolls 6 (the rule list) and 7 (the description), cap 563.
	hud.proceedFromRoster();
	assert.deepEqual( pieces(), { tracks: [ "188,90", "453,67" ], caps: [ "188,53" ] } );
});

test("the rule window: native size, one row per rule the mask opens, the confirm box's question", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_RANDOM, 0x20 );
	assert.deepEqual( battleArenaWindowSize( hud.state().page ), [ 492, 298 ] );
	const view = () =>
		battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members: [] } );
	const buttons = () => view().filter( op => op.kind === "button" ).map( op => op.id );
	const texts = () => view().filter( op => op.kind === "text" ).map( op => op.value );
	assert.deepEqual( buttons().filter( id => id.startsWith( "battle-arena-rule:" ) ), [ "battle-arena-rule:1" ] );
	assert.ok( buttons().includes( "battle-arena-apply" ) );
	assert.ok( view().some( op => op.kind === "frame" && op.prefix.endsWith( "msgbox2_window_" ) ) );
	// The .2dt's captions: the title, the list's header bar, button 8.
	for ( const caption of [ "Arena Registration", "Conflict Rules / Battle Rules", "Registration Completed." ] ) {
		assert.ok( texts().includes( caption ), caption );
	}
	// All seven slot bars draw, none chosen, and no description yet.
	assert.equal( images( view() ).filter( name => name === "com_bar01_mid.texture" ).length, 7 );
	assert.ok( !texts().some( value => value.startsWith( "Earn points" ) ) );
	hud.askConfirm();
	assert.equal( battleArenaConfirmLine( { state: hud.state(), copy } ), null );
	hud.selectRule( arena.ARENA_RULE_SCORE );
	assert.deepEqual( images( view() ).filter( name => name === "com_bar01select_mid.texture" ), [
		"com_bar01select_mid.texture"
	] );
	hud.askConfirm();
	assert.equal(
		battleArenaConfirmLine( { state: hud.state(), copy } ),
		"Do you want to enter [Random matching Arena-Score]?"
	);
});

test("the result window draws the verdict picture, the final scores and the rewards", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const hud = createBattleArenaHud();
	hud.reconcile( {
		match: null,
		result: { arena: 48, outcome: 1, coins: 7, skillExp: 2500, scoreA: 12, scoreB: 3, sequence: 4 },
		registeredMode: -1,
		revision: 2
	} );
	assert.deepEqual( battleArenaWindowSize( hud.state().page ), [ 520, 267 ] );
	const ops = battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members: [] } );
	const texts = ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "Arena Coin : 7" ) );
	assert.ok( texts.includes( "Skill exp : 2500" ) );
	// The dragon side's (second) score left of the ":", the first right.
	assert.deepEqual( images( ops ).filter( name => name.startsWith( "gil_count" ) ), [
		"gil_count_3.texture",
		"gil_count.texture",
		"gil_count_1.texture",
		"gil_count_2.texture"
	] );
	assert.ok( images( ops ).includes( "gil_win.texture" ) );
});

test("the score HUD: digits beside the team marks under the minimap; the rank list unless Flag", () => {
	const hud = createBattleArenaHud();
	const ranks = [ { team: 1, name: "Ana", points: 18 }, { team: 0, name: "Bo", points: 12 } ];
	const feed = rule => ({
		match: { mode: 0, rule, started: true, scoreA: 9, scoreB: 40, ranks },
		result: null,
		registeredMode: -1,
		revision: 3
	});
	hud.reconcile( feed( arena.ARENA_RULE_SCORE ) );
	const ops = battleArenaHudOps( { screenWidth: 1024, state: hud.state() } );
	assert.deepEqual( images( ops ).slice( 0, 6 ), [
		"gil_small_count_4.texture",
		"gil_small_count_0.texture",
		"gil_red_dregon.texture",
		"gil_small_count.texture",
		"gil_blue_tiger.texture",
		"gil_small_count_9.texture"
	] );
	const colon = ops.find( op => op.kind === "image" && op.path.endsWith( "gil_small_count.texture" ) );
	assert.deepEqual( colon.rect, [ 1024 - 262 + 119, 258 - 2, 12, 24 ] );
	assert.ok( images( ops ).includes( "gil_list_frame.texture" ) );
	const later = battleArenaHudOps( { screenWidth: 1024, state: hud.state(), v1696: true } );
	const strip = later.find( op =>
		op.kind === "image" && op.path.endsWith( "gil_list_frame.texture" ) && op.rect[1] === 288 + 145
	);
	assert.deepEqual( strip?.rect, [ 1024 - 262, 288 + 145, 252, 32 ] );
	assert.deepEqual( later.filter( op => op !== strip ), ops );
	// Team 1 draws the red dragon in its rank row (58308B).
	assert.deepEqual( images( ops ).slice( -2 ), [ "gil_red_dregon.texture", "gil_blue_tiger.texture" ] );
	hud.reconcile( feed( arena.ARENA_RULE_FLAG ) );
	assert.ok(
		!images( battleArenaHudOps( { screenWidth: 1024, state: hud.state() } ) ).includes( "gil_list_frame.texture" )
	);
	assert.ok(
		!images( battleArenaHudOps( { screenWidth: 1024, state: hud.state(), v1696: true } ) ).includes(
			"gil_list_frame.texture"
		)
	);
	hud.reconcile( null );
	assert.deepEqual( battleArenaHudOps( { screenWidth: 1024, state: hud.state() } ), [] );
});

test("no client option turns the arena on: the shard's switch alone decides it", () => {
	// A record saved while the Experimental row existed changes nothing.
	const saved = experimentalOptions( { battleArena: true } );
	assert.equal( "battleArena" in saved, false );
	assert.equal( "battleArena" in experimentalGameplay( saved ), false );
});

// ============================================================================
// The arena coin store's client side (#3910 slice 6, same server switch)
// ============================================================================

const commerce = await load( "foundation/gameplay/commerce.ts" );
const { resolveNativeNotice } = await load( "foundation/gameplay/native-notice.ts" );
const { inventoryNotice } = await load( "foundation/gameplay/inventory-notices.ts" );
const { commerceTooltip } = await load( "foundation/ui/commerce-tooltip.ts" );
const { createInventory } = await load( "runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts" );

const encode = value => new TextEncoder().encode( JSON.stringify( value ) );
// One coin-priced package, as the server's shopCatalog writes it: gold first,
// then the coin row (arenastore.go, commerce.go).
const ARENA_OFFER = {
	tab: 101,
	slot: 0,
	refObjId: 71705,
	name: "Ring",
	price: "5400000",
	currency: 1,
	prices: [ { currency: 1, amount: "5400000" }, { currency: 128, amount: "103" } ],
	maxStack: 1
};
const STOCK = { tab: 0, slot: 2, refObjId: 3630, name: "Potion", price: "60", maxStack: 50 };
const catalogue = extra => encode( { version: 1, npc: 17, name: "Exchanger", offers: [ STOCK ], ...extra } );

test("arena offers join the stock only while the arena is on, and are dropped unread while off", () => {
	assert.equal( commerce.SHOP_CURRENCY_ARENA_COIN, 128 );
	const on = commerce.shopCatalog( catalogue( { arenaOffers: [ ARENA_OFFER ] } ), true );
	assert.deepEqual( on.offers.map( row => row.refObjId ), [ 3630, 71705 ] );
	assert.equal( on.offers[1].prices[1].amount, "103" );
	assert.equal( "arenaOffers" in on, false );
	const off = commerce.shopCatalog( catalogue( { arenaOffers: [ ARENA_OFFER ] } ) );
	assert.deepEqual( off.offers.map( row => row.refObjId ), [ 3630 ] );
	// Absent either way, the shop is the plain stock.
	assert.deepEqual( commerce.shopCatalog( catalogue( {} ), true ).offers.map( row => row.refObjId ), [ 3630 ] );
	// The coin row stays foreign to the stock while off, and an arena offer
	// without one is refused while on.
	assert.throws( () => commerce.shopCatalog( catalogue( { offers: [ STOCK, ARENA_OFFER ] } ) ), /price row/ );
	assert.throws(
		() => commerce.shopCatalog( catalogue( { arenaOffers: [ { ...ARENA_OFFER, prices: undefined } ] } ), true ),
		/arena offer/
	);
});

test("the coin shortfall 1:0x4D prints only while the store is open to this client", () => {
	assert.equal( resolveNativeNotice( 1, 0x4d ).kind, "silent" );
	const on = resolveNativeNotice( 1, 0x4d, { arenaStore: true } );
	assert.equal( on.kind, "notice" );
	assert.equal( on.notice.key, "UIIT_MGS_ARENA_NOT_ENOUGH_COIN" );
	assert.equal( inventoryNotice( 0xb06d, Uint8Array.of( 2, 0x4d ) ), null );
	assert.equal(
		inventoryNotice( 0xb06d, Uint8Array.of( 2, 0x4d ), 0, false, true ).key,
		"UIIT_MGS_ARENA_NOT_ENOUGH_COIN"
	);
	assert.equal( arena.BATTLE_ARENA_COPY.UIIT_MGS_ARENA_NOT_ENOUGH_COIN, "Not enough coin to purchase that item" );
});

test("a coin-priced package's tooltip prints its gold line and its Arena Coin line", () => {
	const shop = commerce.shopCatalog( catalogue( { arenaOffers: [ ARENA_OFFER ] } ), true );
	const lines = commerceTooltip( { id: "shop-offer:1" }, { shop }, {
		price: "Price",
		gold: "Gold",
		honor: "Honor",
		point: "P",
		guildPoint: "GP",
		guildPointUnit: "GP",
		nasrunToken: "Tokens",
		nasrunTokenHeld: "You hold",
		arenaCoin: arena.BATTLE_ARENA_COPY.UIIT_MSG_ARENA_HONORMEDAL,
		arenaCoinUnit: "Unit"
	} ).map( row => row.value );
	assert.ok( lines.includes( "Price : 5400000 Gold" ) );
	// The later client's price panel: the coin's name, then its unit (7C1E10).
	assert.ok( lines.includes( "Arena Coin : 103 Unit" ), lines.join( "|" ) );
});

test("a coin-paid buy empties its spent coin stacks only while the arena is on", () => {
	const bought = ( slot, quantity ) => ({
		version: 1,
		npc: 17,
		tab: 0,
		slot: 2,
		quantity,
		items: [ { slot, refObjId: 3630, typeFlags: 0x8ec, name: "Potion", body: [ 46, 14, 0, 0, quantity, 0 ] } ]
	});
	const run = enabled => {
		const inv = createInventory( () => {}, () => {}, () => {} );
		inv.bootstrap( { inventorySlotCount: 109, equipmentSlotCount: 13 } );
		inv.setArenaStore( enabled );
		inv.openShop( 17, 0 );
		inv.receive( 11, catalogue( {} ) );
		// A first buy lands a stack in slot 13 (it stands in for the coins).
		inv.trade( true, 2, 3, 0, 1 );
		inv.receive( 12, encode( bought( 13, 3 ) ) );
		inv.receive( 0xb06d, Uint8Array.of( 1, 8, 0, 2, 1, 13, 3, 0 ) );
		// The paid buy lands slot 14 and names slot 13 emptied.
		inv.trade( true, 2, 1, 0, 1 );
		inv.receive( 12, encode( { ...bought( 14, 1 ), removed: [ 13 ] } ) );
		return inv.state().inventory.map( row => row.slot ).sort( ( a, b ) => a - b );
	};
	assert.deepEqual( run( true ), [ 14 ] );
	assert.deepEqual( run( false ), [ 13, 14 ] );
});

test("the completion button holds its caption: the record's size, widened about its centre when the text is wider", () => {
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_PARTY, 0x20 );
	const copy = key => arena.battleArenaCopy( key ) ?? key;
	// A 6-pixel font: "Registration Completed." is 138 wide, past the
	// record's 112.
	const measure = value => value.length * 6;
	const apply = ops => ops.find( op => op.kind === "button" && op.id === "battle-arena-apply" );
	const record = apply(
		battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members: [] } )
	);
	assert.deepEqual( record.rect, [ 126, 256, 112, 24 ] );
	const fitted = apply(
		battleArenaView( {
			origin: [ 0, 0 ],
			state: hud.state(),
			copy,
			measure,
			members: [],
			completionWidth: measure( copy( "UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION" ) )
		} )
	);
	const width = measure( "Registration Completed." ) + 16;
	assert.equal( fitted.rect[2], width );
	assert.ok( Math.abs( fitted.rect[0] + fitted.rect[2] / 2 - (126 + 56) ) <= 1, "the button stays centred" );
	// It still clears the cancel button (262).
	assert.ok( fitted.rect[0] + fitted.rect[2] < 262 );
	assert.deepEqual( fitButton( [ 0, 0, 112, 24 ], measure( "Cancel" ) ), [ 0, 0, 112, 24 ] );
});

test("the arena buttons show their focus face under the cursor and their press face while held", () => {
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_PARTY, 0x20 );
	const copy = key => arena.battleArenaCopy( key ) ?? key;
	const ops = battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members: [] } );
	const apply = ops.find( op => op.kind === "button" && op.id === "battle-arena-apply" );
	const base = apply.texture;
	assert.match( base, /com_mid_button02\.texture$/ );
	const focus = base.replace( /\.texture$/, "_focus.texture" ),
		press = base.replace( /\.texture$/, "_press.texture" );
	assert.equal( windowButtonFace( apply, null, null ), base );
	assert.equal( windowButtonFace( apply, "battle-arena-apply", null ), focus );
	assert.equal( windowButtonFace( apply, "battle-arena-apply", "battle-arena-apply" ), press );
	// A press dragged off the button shows the plain face.
	assert.equal( windowButtonFace( apply, "battle-arena-cancel", "battle-arena-apply" ), base );
	// Every face is admitted before it is needed, so a hover never blanks the button.
	const pictures = windowOpPictures( ops );
	for ( const path of [ base, focus, press ] ) assert.ok( pictures.includes( path ), path );
});

test("a missing registration or unavailable arena releases the menu and explains why", () => {
	for ( const code of [ 1, 7, 8 ] ) {
		const lane = createBattleArena();
		lane.setEnabled( true );
		lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 0 ], [ 1, arena.ARENA_MODE_RANDOM ], [ 1, 1 ] ) ), NOW );
		const notices = lane.receive( frame( bytes( [ 1, 0xff ], [ 1, code ] ) ), NOW );
		assert.ok( arena.battleArenaCopy( notices[0].key ) );
		assert.equal( !!notices[0].notificationBanner, code !== 1 );
		assert.equal( lane.current().registeredMode, -1 );
	}
});

test("a game-cancelled close (0xFF case 6) releases the registration the ack recorded", () => {
	const lane = createBattleArena();
	lane.setEnabled( true );
	lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 0 ], [ 1, arena.ARENA_MODE_RANDOM ], [ 1, 1 ] ) ), NOW );
	assert.equal( lane.current().registeredMode, arena.ARENA_MODE_RANDOM );
	const notices = lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 6 ] ) ), NOW );
	assert.deepEqual( notices.map( n => n.key ), [ "UIIT_MGS_ARENA_NO_MATCH" ] );
	assert.equal( notices[0].notificationBanner, true );
	assert.equal( lane.current().registeredMode, -1 );
	// Another refusal leaves a registration alone.
	lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 0 ], [ 1, arena.ARENA_MODE_RANDOM ], [ 1, 1 ] ) ), NOW );
	lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 2 ] ) ), NOW );
	assert.equal( lane.current().registeredMode, arena.ARENA_MODE_RANDOM );
});

test("the score HUD's numbers meet their marks as the number controls place them, and the marks fill their controls", () => {
	const hud = createBattleArenaHud();
	hud.reconcile( {
		match: { mode: 0, rule: arena.ARENA_RULE_FLAG, started: true, scoreA: 9, scoreB: 40, ranks: [] },
		result: null,
		registeredMode: -1,
		revision: 1
	} );
	const ox = 1024 - 262, top = 258;
	const rects = Object.fromEntries(
		battleArenaHudOps( { screenWidth: 1024, state: hud.state() } )
			.filter( op => op.kind === "image" )
			.map( op => [ op.path.slice( op.path.lastIndexOf( "/" ) + 1 ), op.rect ] )
	);
	// Control 10 (mode 0) ends its number at its x, 78; 14 (mode 1)
	// starts at its x, 174; both at the controls' top.
	assert.deepEqual( rects["gil_small_count_4.texture"], [ ox + 78 - 24, top, 12, 24 ] );
	assert.deepEqual( rects["gil_small_count_0.texture"], [ ox + 78 - 12, top, 12, 24 ] );
	assert.deepEqual( rects["gil_small_count_9.texture"], [ ox + 174, top, 12, 24 ] );
	assert.deepEqual( rects["gil_red_dregon.texture"], [ ox + 90, top, 19, 19 ] );
	assert.deepEqual( rects["gil_blue_tiger.texture"], [ ox + 142, top, 19, 19 ] );
});

test('the rank rows print the place as "%d.", centre the points, and stop at the first pointless entry', () => {
	const hud = createBattleArenaHud();
	const ranks = [
		{ team: 1, name: "Ana", points: 18 },
		{ team: 0, name: "Bo", points: 0 },
		{ team: 1, name: "Cy", points: 5 }
	];
	hud.reconcile( {
		match: { mode: 0, rule: arena.ARENA_RULE_SCORE, started: true, scoreA: 0, scoreB: 0, ranks },
		result: null,
		registeredMode: -1,
		revision: 1
	} );
	const ops = battleArenaHudOps( { screenWidth: 1024, state: hud.state() } );
	const texts = ops.filter( op => op.kind === "text" );
	assert.deepEqual( texts.map( op => op.value ), [ "1.", "Ana", "18" ] );
	assert.equal( texts.find( op => op.value === "18" ).hAlign, 1 );
	assert.equal( texts.find( op => op.value === "Ana" ).hAlign, 0 );
	const mark = ops.filter( op => op.kind === "image" && op.path.endsWith( "gil_red_dregon.texture" ) ).pop();
	assert.deepEqual( mark.rect, [ 1024 - 262 + 24, 288 + 5 + 1, 19, 19 ] );
});

test("the arena windows open where the later client puts them", () => {
	assert.deepEqual( battleArenaWindowOrigin( "result", 1024, 768 ), [ 512 - 260, 384 - 133 ] );
	assert.deepEqual( battleArenaWindowOrigin( "result", 1920, 1080 ), [ 960 - 260, 540 - 133 ] );
	assert.deepEqual( battleArenaWindowOrigin( "rule", 1920, 1080 ), [ 421, 195 ] );
	assert.deepEqual( battleArenaWindowOrigin( "roster", 1920, 1080 ), [ 303, 153 ] );
});

test("the result window's pictures fill their controls, its losing score ends at its control, its rewards centred", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const hud = createBattleArenaHud();
	hud.reconcile( {
		match: null,
		result: { arena: 48, outcome: 1, coins: 7, skillExp: 2500, scoreA: 12, scoreB: 3, sequence: 4 },
		registeredMode: -1,
		revision: 2
	} );
	const ops = battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members: [] } );
	const rect = name => ops.find( op => op.kind === "image" && op.path.endsWith( "/" + name ) ).rect;
	assert.deepEqual( rect( "gil_arena_dragon_team.texture" ), [ 98, 57, 34, 34 ] );
	assert.deepEqual( rect( "gil_arena_tiger_team.texture" ), [ 388, 57, 34, 34 ] );
	assert.deepEqual( rect( "gil_win.texture" ), [ 173, 54, 181, 40 ] );
	assert.deepEqual( rect( "gil_count_3.texture" ), [ 241 - 21, 110, 21, 31 ] );
	assert.deepEqual( rect( "gil_count_1.texture" ), [ 274, 110, 21, 31 ] );
	for ( const value of [ "Arena Coin : 7", "Skill exp : 2500" ] ) {
		assert.equal( ops.find( op => op.kind === "text" && op.value === value ).hAlign, 1, value );
	}
});

test("the formation centres a member's name in its cell", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_GUILD, 0x20 );
	const members = [ { id: 1, name: "Ana", level: 90 } ];
	const ops = battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members } );
	const name = ops.find( op => op.kind === "text" && op.value === "Ana" );
	assert.deepEqual( name.rect, [ 25 + 58, 89 + 7, 160, 14 ] );
	assert.equal( name.hAlign, 1 );
});

test("the rule description breaks its rows at the text box's own width", () => {
	const copy = key => arena.BATTLE_ARENA_COPY[key] ?? key;
	const hud = createBattleArenaHud();
	hud.openRegistration( arena.ARENA_MODE_RANDOM, 0x60 );
	hud.selectRule( arena.ARENA_RULE_SCORE );
	const description = copy( "UIIT_MSG_ARENA_JOIN_WINDOW_DESCRIPTION_SCORE" );
	const rows = battleArenaView( { origin: [ 0, 0 ], state: hud.state(), copy, measure: fixedMeasure, members: [] } )
		.filter( op => op.kind === "text" && op.rect[0] === 231 );
	assert.ok( rows.length > 1 );
	// Every row fits the 209-pixel box, and the rows hold the whole text.
	for ( const row of rows ) assert.ok( fixedMeasure( row.value.trimEnd() ) <= 209, row.value );
	assert.equal( rows.map( row => row.value ).join( "" ), description );
	// Each row is a 23-pixel CNIFListCtrl slot across the box, its text
	// centred both ways (the record's HAlign 1 and VAlign 1).
	rows.forEach( ( row, index ) => {
		assert.deepEqual( row.rect, [ 231, 64 + index * 23, 209, 23 ] );
		assert.equal( row.hAlign, 1 );
		assert.equal( row.vAlign, 1 );
	} );
});

test("the flag cases: 0x89 prints the carrier's refusal, 0x82 arms the local player's 5-second gauge", () => {
	const carrying = arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0x89 ] ) );
	assert.equal( carrying.notices[0].key, "UIIT_MGS_ARENA_ERR_FLAG_PICKUP" );
	assert.equal( arena.battleArenaCopy( "UIIT_MGS_ARENA_ERR_FLAG_PICKUP" ), "You already have a flag." );
	assert.deepEqual( arena.decodeArenaNotice( bytes( [ 1, 0xff ], [ 1, 0x82 ] ) ), { kind: "gauge", seconds: 5 } );
	const lane = createBattleArena();
	lane.setEnabled( true );
	assert.equal( lane.current().gauge, undefined );
	assert.deepEqual( lane.receive( frame( bytes( [ 1, 0xff ], [ 1, 0x82 ] ) ), NOW ), [] );
	const gauge = { seconds: 5, startedAtMs: NOW };
	assert.deepEqual( lane.current().gauge, gauge );
	// The dress bar shows it for the local player only; the one armed
	// last wins (one gauge per player, 9DAFE0).
	const feed = lane.current();
	assert.deepEqual( battleArenaGauge( undefined, feed, true ), gauge );
	assert.equal( battleArenaGauge( undefined, feed, false ), undefined );
	const dress = { seconds: 3, startedAtMs: NOW + 1 };
	assert.deepEqual( battleArenaGauge( dress, feed, true ), dress );
	assert.deepEqual( battleArenaGauge( { seconds: 3, startedAtMs: NOW - 1 }, feed, true ), gauge );
	lane.setEnabled( false );
	lane.setEnabled( true );
	assert.equal( lane.current().gauge, undefined );
});
