/*
===========================================================================

pvp-duel-watch.test.mjs - the ranked duel's spectators on the client

Owner, 2026-12-12: "spectator mode (3rd column in the PVP popup)": the
running matches in a paged column, a double-click watches one in a free
camera (W A S D, Shift faster, Ctrl down, E up), and a HUD button
leaves. The decoder reads the server's list and watch words
(apps/server/internal/game/item/wire/pvpduel.go), the HUD turns the
column's clicks into asks, the view draws the column and the overlay's
Stop watching, and the free camera flies with the spectator's keys.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createPvpDuel, OP_PVP_DUEL_EVENT, pvpDuelCommandBody } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/pvp-duel/pvp-duel.ts"
);
const { pvpQueueView: pvpQueueViewRaw } = await import( "../../src/engine/runtime/ui/hud/pvp-duel-view.ts" );
const { pvpDuelOverlay: pvpDuelOverlayRaw, pvpDuelOverlayBottom } = await import(
	"../../src/engine/runtime/ui/hud/pvp-duel-overlay.ts"
);
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

// The text lookup the windows receive: the port's own table, then the
// shipped rows the duel reuses.
const SHIPPED = new Map( [
	[ "UIIT_CTL_TC_HONOR_RANK", "Rank" ],
	[ "UIIT_STT_TITLE", "Name" ],
	[ "UIIT_STT_LEVEL", "Level" ],
	[ "UIIT_CTL_LEAVE_PARTY", "Leave" ]
] );
function copy( key ) {
	return portCopy( key ) || SHIPPED.get( key ) || "";
}

const pvpQueueView = input => pvpQueueViewRaw( input, copy );
const pvpDuelOverlay = input => pvpDuelOverlayRaw( input, copy );

const { createPvpDuelHud, LIVE_ASK_MS, STATUS_MS } = await import(
	"../../src/engine/runtime/ui/hud/pvp-duel-hud.ts"
);
const { createFreeCameraFades, FREE_CAMERA_BOOST, seedFreeCamera, stepFreeCamera } = await import(
	"../../src/engine/foundation/rendering/free-camera.ts"
);

const NOW = 1_000_000;
const MATCH_ID = 7;
const ROW_ON = { experimental: { state: () => ({ saved: { pvpQueue: true } }) }, overlayBottom: pvpDuelOverlayBottom };
const UNRATED = { rating: 0, wins: 0, losses: 0, rank: 0 };
// The server's lobby word (event 7): the feed is available after it.
const LOBBY = [ 7, 0, 0, 0, 0, 1, 0 ];
// One page of two running matches: a 1v1 (Al vs Bo, 1 - 0, round 2 of
// the fight) and a 2v2 (Cy and Di vs Ed and Fa).
const MATCHES = [
	8,
	0,
	0,
	3,
	0,
	2,
	...[ MATCH_ID, 0, 0, 0, 1, 2, 2, 1, 0, 2 ],
	...[ 0, 2, 65, 108, 0xe8, 0x03 ],
	...[ 1, 2, 66, 111, 0xe8, 0x03 ],
	...[ 9, 0, 0, 0, 2, 1, 1, 0, 0, 4 ],
	...[ 0, 2, 67, 121, 0, 0 ],
	...[ 0, 2, 68, 105, 0, 0 ],
	...[ 1, 2, 69, 100, 0, 0 ],
	...[ 1, 2, 70, 97, 0, 0 ]
];
const WATCH = [ 9, MATCH_ID, 0, 0, 0 ];
const UNWATCH = [ 9, 0, 0, 0, 0 ];
const FRAME_SECONDS = 0.05;
const NO_KEYS = {
	forward: false,
	back: false,
	strafeRight: false,
	strafeLeft: false,
	turnLeft: false,
	turnRight: false,
	pitchUp: false,
	pitchDown: false,
	rollPositive: false,
	rollNegative: false
};

/*
================
frame
================
*/
function frame( bytes ) {
	return { opcode: OP_PVP_DUEL_EVENT, payload: new Uint8Array( bytes ) };
}

/*
================
duelBytes

A duel state in the server's layout, with no fighters.
================
*/
function duelBytes( phase, round, ours, theirs ) {
	const bytes = new Uint8Array( 23 );
	bytes.set( [ 3, 1, phase, round, ours, theirs ] );
	return [ ...bytes ];
}

/*
================
must
================
*/
function must( value ) {
	assert.ok( value );
	return value;
}

/*
================
feed
================
*/
/**
 * @param {Partial<import("../../src/engine/contracts/pvp-duel.ts").PvpDuelFeed>} overrides
 * @returns {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelFeed}
 */
function feed( overrides = {} ) {
	return {
		available: true,
		standings: [ UNRATED, UNRATED ],
		queue: null,
		match: null,
		leashForfeitAtMs: null,
		result: null,
		resultRevision: 0,
		board: null,
		lobby: null,
		revision: 1,
		...overrides
	};
}

const buttons = ops => ops.filter( op => op.kind === "button" ).map( op => op.id );
const texts = ops => ops.filter( op => op.kind === "text" ).map( op => op.value );

test("the running matches' page decodes with each side's fighters", () => {
	const duel = createPvpDuel();
	duel.receive( frame( LOBBY ), NOW );
	duel.receive( frame( MATCHES ), NOW );
	const live = must( must( duel.current() ).live );
	assert.deepEqual( [ live.page, live.pages, live.matches.length ], [ 0, 3, 2 ] );
	const [one, two] = live.matches;
	assert.deepEqual( [ one.id, one.mode, one.phase, one.round, one.wins ], [ MATCH_ID, 1, "fight", 2, [ 1, 0 ] ] );
	assert.deepEqual( one.fighters, [ { ours: true, name: "Al", rating: 1000 }, {
		ours: false,
		name: "Bo",
		rating: 1000
	} ] );
	assert.equal( two.fighters.filter( f => f.ours ).length, 2 );
	assert.throws( () => duel.receive( frame( MATCHES.slice( 0, -1 ) ), NOW ), /Truncated|Invalid/ );
});

test("watching names the match, words the rounds by colour, and its end drops the match", () => {
	const duel = createPvpDuel();
	const said = () => duel.takeNotices().map( notice => notice.text );
	duel.receive( frame( LOBBY ), NOW );
	duel.receive( frame( WATCH ), NOW );
	assert.equal( must( duel.current() ).watching, MATCH_ID );
	assert.match( said()[0] ?? "", /^Spectating\./ );
	duel.receive( frame( duelBytes( 2, 1, 0, 0 ) ), NOW );
	duel.receive( frame( duelBytes( 3, 2, 0, 1 ) ), NOW );
	assert.deepEqual( said(), [ "Round 1 - fight!", "Red takes round 1." ] );
	duel.receive( frame( UNWATCH ), NOW );
	const after = must( duel.current() );
	assert.deepEqual( [ after.watching, after.match ], [ 0, null ] );
	assert.deepEqual( said(), [ "You stopped spectating." ] );
});

test("the spectators' asks carry the server's layouts", () => {
	assert.deepEqual( [ ...pvpDuelCommandBody( { kind: "pvp-duel-matches", page: 258 } ) ], [ 5, 2, 1 ] );
	assert.deepEqual( [ ...pvpDuelCommandBody( { kind: "pvp-duel-watch", id: 0x01020304 } ) ], [ 6, 4, 3, 2, 1 ] );
	assert.deepEqual( [ ...pvpDuelCommandBody( { kind: "pvp-duel-unwatch" } ) ], [ 7 ] );
});

test("the queue window's third column lists the page's matches and pages on", () => {
	const duel = createPvpDuel();
	duel.receive( frame( LOBBY ), NOW );
	duel.receive( frame( MATCHES ), NOW );
	const ops = pvpQueueView( { origin: [ 0, 0 ], feed: duel.current(), party: { size: 1, leader: false }, now: NOW } );
	const ids = buttons( ops );
	assert.ok( ids.includes( "pvp-duel-live:" + MATCH_ID ) && ids.includes( "pvp-duel-live:9" ) );
	assert.ok( ids.includes( "pvp-duel-live-next" ) && !ids.includes( "pvp-duel-live-previous" ), "page 1 of 3" );
	assert.ok( texts( ops ).some( t => t.startsWith( "Al vs Bo" ) ) );
	assert.ok( texts( ops ).some( t => t.startsWith( "Cy +1 vs Ed +1" ) ) );
	assert.equal( new Set( ids ).size, ids.length, "no control twice" );
	const empty = pvpQueueView( { origin: [ 0, 0 ], feed: feed(), party: { size: 1, leader: false }, now: NOW } );
	assert.ok( texts( empty ).includes( "No match is running." ) );
	const rows = ops.filter( op => op.kind === "button" && op.id.startsWith( "pvp-duel-live:" ) );
	for ( const row of rows ) assert.ok( row.rect[0] + row.rect[2] <= 708, "the column stays inside the window" );
});

test("one click on a row watches it", () => {
	const hud = createPvpDuelHud( ROW_ON );
	const row = "pvp-duel-live:" + MATCH_ID;
	assert.deepEqual( hud.click( row, NOW ), { kind: "pvp-duel-watch", id: MATCH_ID } );
	assert.deepEqual( hud.click( "pvp-duel-live:9", NOW + 1 ), { kind: "pvp-duel-watch", id: 9 } );
	assert.deepEqual( hud.click( "pvp-duel-unwatch", NOW ), { kind: "pvp-duel-unwatch" } );
	assert.deepEqual( hud.click( "pvp-duel-live-next", NOW ), { kind: "pvp-duel-matches", page: 1 } );
});

test("the open queue window asks for the running matches between status asks", () => {
	const hud = createPvpDuelHud( ROW_ON );
	const known = feed( { lobby: { queued: [ 0, 0 ], matches: 1 } } );
	assert.deepEqual( hud.statusOpened( NOW ), { kind: "pvp-duel-status" } );
	assert.deepEqual( hud.statusAsk( known, true, NOW ), { kind: "pvp-duel-matches", page: 0 } );
	assert.equal( hud.statusAsk( known, true, NOW + LIVE_ASK_MS - 1 ), null );
	assert.deepEqual( hud.statusAsk( known, true, NOW + LIVE_ASK_MS ), { kind: "pvp-duel-matches", page: 0 } );
	assert.equal( hud.statusAsk( known, false, NOW + 2 * LIVE_ASK_MS ), null, "a shut window asks nothing" );
	assert.deepEqual( hud.statusAsk( known, true, NOW + STATUS_MS ), { kind: "pvp-duel-status" }, "the status first" );
});

test("a spectator's overlay offers Stop watching under the pill, and the target window moves below it", () => {
	/** @type {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelMatch} */
	const watched = {
		mode: 1,
		phase: "fight",
		phaseEndsAtMs: NOW + 60_000,
		round: 1,
		ours: 0,
		theirs: 0,
		region: 1,
		x: 0,
		z: 0,
		radius: 500,
		fighters: []
	};
	const spectating = feed( { match: watched, watching: MATCH_ID } );
	const ops = pvpDuelOverlay( { screenWidth: 1024, feed: spectating, now: NOW, resultUntil: 0 } );
	const stop = must( ops.find( op => op.kind === "button" && op.id === "pvp-duel-unwatch" ) );
	const bottom = pvpDuelOverlayBottom( spectating, NOW, 0 );
	assert.ok( stop.rect[1] + stop.rect[3] <= bottom, "the button ends above the overlay's bottom" );
	const warmup = feed( { match: { ...watched, phase: "countdown", held: true } } );
	assert.ok( bottom > pvpDuelOverlayBottom( warmup, NOW, 0 ), "a pill without a button ends higher" );
	const fighter = pvpDuelOverlay( { screenWidth: 1024, feed: feed( { match: watched } ), now: NOW, resultUntil: 0 } );
	assert.ok( !buttons( fighter ).includes( "pvp-duel-unwatch" ) );
});

test("the spectator's keys fly up, down and faster; the native keys never do", () => {
	/** @type {{ eye: [number, number, number], target: [number, number, number] }} */
	const camera = { eye: [ 0, 10, 50 ], target: [ 0, 0, 0 ] };
	const fly = ( keys, frames ) => {
		const rig = seedFreeCamera( camera ), fades = createFreeCameraFades();
		for ( let i = 0; i < frames; i++ ) stepFreeCamera( rig, fades, { ...NO_KEYS, ...keys }, 100, FRAME_SECONDS );
		return rig;
	};
	const up = fly( { rise: true }, 10 ), down = fly( { sink: true }, 10 );
	assert.ok( Math.abs( up.target[1] - 50 ) < 1e-3, "rise climbs at the move speed: " + up.target[1] );
	assert.ok( Math.abs( down.target[1] + 50 ) < 1e-3, "sink falls at the move speed: " + down.target[1] );
	const fast = fly( { rise: true, boost: true }, 10 );
	assert.ok( Math.abs( fast.target[1] - 50 * FREE_CAMERA_BOOST ) < 1e-2 );
	const still = fly( {}, 10 );
	assert.deepEqual( still.target, [ 0, 0, 0 ] );
	assert.equal( still.moved, false );
});

test("a spectator's rig takes the drag's look and keeps its own place", async () => {
	const { createFreeFly } = await import( "../../src/engine/runtime/world/free-fly.ts" );
	const fly = createFreeFly();
	/** @type {{ eye: [number, number, number], target: [number, number, number] }} */
	const seed = { eye: [ 0, 10, 50 ], target: [ 0, 0, 0 ] };
	fly.setFree( true );
	assert.equal( fly.step( seed, NOW ), null, "no look and no key: the held camera stays" );
	fly.setLook( { yaw: Math.PI / 2, pitch: 0 } );
	const view = must( fly.step( seed, NOW + 16 ) );
	assert.deepEqual( view.target, [ 0, 0, 0 ] );
	assert.ok(
		Math.abs( view.eye[0] - Math.hypot( 10, 50 ) ) < 1e-3 && Math.abs( view.eye[1] ) < 1e-3,
		"east of the target"
	);
});

test("the spectator's key profile: W A S D, E up, Ctrl or Q down, Shift faster, and no arrow walk", async () => {
	const { createRuntimeKeys } = await import( "../../src/engine/runtime/runtime-keys.ts" );
	const sent = [];
	// No text field holds the keyboard (runtime-keys.ts textFocused).
	globalThis.document ??= /** @type {any} */ ({ activeElement: null });
	globalThis.HTMLInputElement ??= /** @type {any} */ (class {});
	globalThis.HTMLTextAreaElement ??= /** @type {any} */ (class {});
	const keys = createRuntimeKeys( {
		arrowKey: ( key, down ) => (sent.push( [ key, down ] ), 1),
		drawnLocal: () => undefined,
		walk: () => {},
		turn: () => {},
		ready: () => true
	} );
	keys.setSpectator( true );
	const press = code => keys.input( { kind: "key", code, down: true, timeMs: NOW } );
	for ( const code of [ "KeyW", "KeyE", "ControlLeft", "ShiftRight", "ArrowUp" ] ) press( code );
	const held = must( keys.freeCameraKeys() );
	assert.deepEqual(
		[ held.forward, held.rise, held.sink, held.boost, held.rollNegative, held.pitchUp ],
		[ true, true, true, true, false, false ]
	);
	assert.deepEqual( sent, [], "the arrows walk nobody while spectating" );
	keys.input( { kind: "key", code: "ControlLeft", down: false, timeMs: NOW } );
	press( "KeyQ" );
	assert.equal( must( keys.freeCameraKeys() ).sink, true, "Q sinks too (Ctrl+W closes the tab)" );
	keys.setSpectator( false );
	assert.equal( keys.freeCameraKeys(), null );
});

test("while spectating, the flight keys never reach the interface's shortcuts", async () => {
	const { createRuntimeKeys } = await import( "../../src/engine/runtime/runtime-keys.ts" );
	const { createUiEvents } = await import( "../../src/engine/runtime/runtime-ui-events.ts" );
	const keys = createRuntimeKeys( {
		arrowKey: () => 1,
		drawnLocal: () => undefined,
		walk: () => {},
		turn: () => {},
		ready: () => true
	} );
	/** @type {string[]} */
	const forwarded = [];
	// Every other port answers nothing; the events owner reads only these.
	const ports = new Proxy( {}, {
		get: ( _target, name ) => {
			if ( name === "spectatorFlies" ) return code => keys.spectatorFlies( code );
			if ( name === "forward" ) return event => forwarded.push( event.code ?? event.kind );
			return () => undefined;
		}
	} );
	const events = createUiEvents( /** @type {any} */ (ports) );
	const press = code => events.event( { kind: "key", code } );
	press( "KeyS" );
	keys.setSpectator( true );
	for ( const code of [ "KeyW", "KeyA", "KeyS", "KeyD", "KeyE", "KeyQ", "ControlLeft", "ShiftRight", "KeyI" ] ) {
		press( code );
	}
	keys.setSpectator( false );
	press( "KeyE" );
	assert.deepEqual( forwarded, [ "KeyS", "KeyI", "KeyE" ], "only the flight keys are kept, and only while watching" );
});

test("the blue dragon wins a timeout and only fighters reset skill clocks once before warmup", () => {
	for ( const watched of [ false, true ] ) {
		let resets = 0;
		const duel = createPvpDuel();
		duel.receive( frame( LOBBY ), NOW );
		if ( watched ) duel.receive( frame( WATCH ), NOW );
		duel.receive( frame( duelBytes( 2, 1, 0, 0 ) ), NOW );
		duel.receive( frame( duelBytes( 3, 2, 1, 0 ) ), NOW );
		if ( watched ) assert.ok( duel.takeNotices().some( n => n.text === "Blue takes round 1." ) );
		for ( const phase of [ 1, 1, 2 ] ) {
			duel.receive( frame( duelBytes( phase, 2, 1, 0 ) ), NOW );
			if ( duel.takeSkillReset() ) resets++;
		}
		assert.equal( resets, watched ? 0 : 1 );
	}
});

test("live strike totals and timeout HP stay aligned with the two marks", () => {
	const duel = createPvpDuel();
	duel.receive( frame( LOBBY ), NOW );
	duel.receive( frame( WATCH ), NOW );
	const state = duelBytes( 2, 1, 0, 0 );
	state[22] = 2;
	state.push( 0, 2, 65, 108, 0, 0, 1, 2, 66, 111, 0, 0, 210, 4, 0, 0, 0, 0, 0, 0, 100, 0, 62, 0 );
	for ( const watching of [ 0, MATCH_ID ] ) {
		const bytes = watching ? [ ...state, 100, 0, 0, 0, 100, 0, 0, 0, 62, 0, 0, 0, 100, 0, 0, 0 ] : state;
		duel.receive( frame( bytes ), NOW );
		const match = must( must( duel.current() ).match );
		assert.deepEqual( match.meter, { damage: [ 1234, 0 ], hp: [ 100, 62 ] } );
		assert.equal( match.fighters[1].hp, watching ? 62 : undefined );
		const model = feed( { watching, match } );
		const ops = pvpDuelOverlay( { feed: model, screenWidth: 1024, now: NOW, resultUntil: 0 } );
		for ( const value of [ "1,234", "100%", "62%", "Timeout HP" ] ) {
			assert.ok( ops.some( op => op.kind === "text" && op.value === value ) );
		}
		assert.ok( ops.every( op => op.rect[1] + op.rect[3] <= pvpDuelOverlayBottom( model, NOW, 0 ) ) );
	}
	assert.throws( () => duel.receive( frame( [ ...state, 0 ] ), NOW ), /tail/ );
});

test("spectator inspection only selects roster players", async () => {
	const { createWorldInput } = await import( "../../src/engine/runtime/runtime-world-input.ts" );
	/** @type {unknown[]} */
	const sent = [];
	const input = createWorldInput(
		/** @type {any} */ ({
			frontendPhase: () => "world",
			sessionPhase: () => "world",
			gameplay: () => ({ localGid: 1, pvpDuel: { watching: 7, match: { fighters: [ { name: "Al" } ] } } }),
			pickEntity: ( /** @type {number} */ x ) => x || null,
			read: ( /** @type {number} */ gid ) => ({
				kind: gid === 4 ? "cos" : "player",
				name: gid === 3 ? "Other" : "Al"
			}),
			command: ( /** @type {unknown} */ c ) => sent.push( c )
		})
	);
	for ( const gid of [ 0, 1, 2, 3, 4 ] ) input.inspectFighter( gid, 10 );
	assert.deepEqual( sent, [ { kind: "select", gid: 2 } ] );
});
