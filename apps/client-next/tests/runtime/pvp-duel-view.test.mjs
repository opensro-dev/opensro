/*
===========================================================================

pvp-duel-view.test.mjs - the ranked duel's windows, overlay and HUD state

The queue window offers each mode only when the player can start it,
the overlay shows the queue pill, the match line, the leash warning and
the verdict card in their turns and nothing once a match is over, the
PvP Kings window crowns the first place and pages, and the HUD owner
turns clicks into the server's asks and keeps the status cadence.
Port-only, custom (SRO_PVP_QUEUE).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { pvpDuelClockEnd, pvpKingsView: pvpKingsViewRaw, pvpQueueView: pvpQueueViewRaw, clock } = await import(
	"../../src/engine/runtime/ui/hud/pvp-duel-view.ts"
);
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
const pvpKingsView = input => pvpKingsViewRaw( input, copy );
const pvpDuelOverlay = input => pvpDuelOverlayRaw( input, copy );

const { createPvpDuelHud, STATUS_MS } = await import(
	"../../src/engine/runtime/ui/hud/pvp-duel-hud.ts"
);
const { pvpCountPulseAlpha } = await import( "../../src/engine/foundation/gameplay/pvp-duel.ts" );
const { cornerCountQuads } = await import( "../../src/engine/foundation/ui/item-count.ts" );

const NOW = 1_000_000;
// One step of the count's pulse (foundation/gameplay/pvp-duel.ts: 2400 ms in 12 steps).
const PULSE_STEP_MS = 200;
// The Experimental row "PvP queue" on, and the view's own overlay measure.
const ROW_ON = { experimental: { state: () => ({ saved: { pvpQueue: true } }) }, overlayBottom: pvpDuelOverlayBottom };
const STANDING = { rating: 1016, wins: 3, losses: 1, rank: 2 };
const UNRATED = { rating: 0, wins: 0, losses: 0, rank: 0 };

/*
================
feed

A feed with the given overrides.
================
*/
/**
 * @param {Partial<import("../../src/engine/contracts/pvp-duel.ts").PvpDuelFeed>} overrides
 * @returns {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelFeed}
 */
function feed( overrides = {} ) {
	return {
		available: true,
		standings: [ STANDING, UNRATED ],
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

/*
================
match
================
*/
/**
 * @param {Partial<import("../../src/engine/contracts/pvp-duel.ts").PvpDuelMatch>} overrides
 * @returns {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelMatch}
 */
function match( overrides = {} ) {
	return {
		mode: 1,
		phase: "countdown",
		phaseEndsAtMs: NOW + 14_000,
		round: 1,
		ours: 0,
		theirs: 0,
		region: 1,
		x: 0,
		z: 0,
		radius: 500,
		fighters: [],
		...overrides
	};
}

/*
================
texts / buttons
================
*/
// The room a table cell keeps from its box's inner edge.
const TABLE_PADDING = 8;
const texts = ops => ops.filter( op => op.kind === "text" ).map( op => op.value );

test("the windows and the overlay ask for text keys and never spell their captions", () => {
	const raw = key => key;
	const queue = texts(
		pvpQueueViewRaw( { origin: [ 0, 0 ], feed: feed(), party: { size: 1, leader: false }, now: NOW }, raw )
	);
	assert.ok( queue.includes( "UIIT_PORT_PVP_DUEL_QUEUE_TITLE" ) );
	assert.ok( queue.includes( "UIIT_PORT_PVP_DUEL_FIND_MATCH" ) );
	assert.ok( queue.includes( "UIIT_PORT_PVP_DUEL_MODE_1" ) );
	const pill = texts(
		pvpDuelOverlayRaw( {
			screenWidth: 1024,
			feed: feed( { queue: { mode: 1, sinceMs: NOW - 1000, estimateMs: 10_000 }, available: true } ),
			now: NOW,
			resultUntil: 0
		}, raw )
	);
	assert.ok( pill.includes( "UIIT_PORT_PVP_DUEL_FINDING" ) );
});
const buttons = ops => ops.filter( op => op.kind === "button" ).map( op => op.id );

test("the queue window waits for the status answer", () => {
	const ops = pvpQueueView( { origin: [ 0, 0 ], feed: null, party: { size: 1, leader: false }, now: NOW } );
	assert.deepEqual( buttons( ops ), [] );
	assert.ok( texts( ops ).includes( "Asking the shard..." ) );
});

test("the queue window offers 2v2 only to the leader of a party of two", () => {
	const solo = pvpQueueView( { origin: [ 0, 0 ], feed: feed(), party: { size: 1, leader: false }, now: NOW } );
	assert.deepEqual( buttons( solo ), [ "pvp-duel-join:1" ] );
	assert.ok( texts( solo ).includes( "Needs a party of exactly two." ) );
	assert.ok( texts( solo ).includes( "Rating 1016" ) );
	assert.ok( texts( solo ).some( line => line.includes( "50 m" ) && line.includes( "5 s outside" ) ) );
	assert.ok( texts( solo ).includes( "Rank #2" ) );
	const member = pvpQueueView( { origin: [ 0, 0 ], feed: feed(), party: { size: 2, leader: false }, now: NOW } );
	assert.ok( texts( member ).includes( "Only the party leader can queue." ) );
	const leader = pvpQueueView( { origin: [ 0, 0 ], feed: feed(), party: { size: 2, leader: true }, now: NOW } );
	assert.deepEqual( buttons( leader ), [ "pvp-duel-join:1", "pvp-duel-join:2" ] );
});

test("a queued player sees only Leave, and the window counts the wait", () => {
	const queued = feed( { queue: { mode: 1, sinceMs: NOW - 42_000, estimateMs: 70_000 } } );
	const ops = pvpQueueView( { origin: [ 0, 0 ], feed: queued, party: { size: 2, leader: true }, now: NOW } );
	assert.deepEqual( buttons( ops ), [ "pvp-duel-leave" ] );
	assert.ok( texts( ops ).includes( "Searching 0:42  -  estimated 1:10" ) );
});

test("the queue window and the top-center pill never share a control", () => {
	// Queued with the window open, both offer Leave in one frame; the UI
	// refuses two controls of one identity (owner 2026-12-12: "Runtime
	// failed: Error: Duplicate UI control identity: pvp-duel-leave").
	const queue = { sinceMs: NOW - 42_000, estimateMs: 70_000 };
	const states = [
		feed(),
		feed( { queue: { mode: 1, ...queue } } ),
		feed( { queue: { mode: 2, ...queue } } ),
		feed( { match: match() } )
	];
	for ( const state of states ) {
		const window = pvpQueueView( { origin: [ 0, 0 ], feed: state, party: { size: 2, leader: true }, now: NOW } );
		const pill = pvpDuelOverlay( { screenWidth: 1024, feed: state, now: NOW, resultUntil: 0 } );
		const ids = [ ...buttons( window ), ...buttons( pill ) ];
		assert.equal( new Set( ids ).size, ids.length, ids.join( "," ) );
	}
	const queued = feed( { queue: { mode: 1, ...queue } } );
	const pill = buttons( pvpDuelOverlay( { screenWidth: 1024, feed: queued, now: NOW, resultUntil: 0 } ) );
	const hud = createPvpDuelHud( ROW_ON );
	assert.deepEqual(
		pill.map( id => hud.click( id, NOW ) ),
		[ { kind: "pvp-duel-leave" } ],
		"the pill's Leave leaves"
	);
});

test("the overlay walks the queue, the match, the leash and the verdict", () => {
	const at = ( f, resultUntil = 0 ) =>
		texts( pvpDuelOverlay( { screenWidth: 1024, feed: f, now: NOW, resultUntil } ) );
	assert.deepEqual( at( feed() ), [] );
	const pill = at( feed( { queue: { mode: 2, sinceMs: NOW - 42_000, estimateMs: 70_000 } } ) );
	assert.ok( pill.includes( "Finding 2 vs 2 match  0:42" ) );
	assert.ok( pill.includes( "Estimated wait 1:10" ) );
	assert.ok( at( feed( { match: match() } ) ).includes( "Buff up 0:14  -  Stay within 50 m of center" ) );
	const held = match( { held: true, phaseEndsAtMs: NOW - 32_000 } );
	assert.ok( at( feed( { match: held } ) ).includes( "Protected  |  Waiting for fighters  0:32" ) );
	const fight = match( { phase: "fight", phaseEndsAtMs: NOW + 83_000, round: 2, ours: 1 } );
	assert.ok( at( feed( { match: fight } ) ).includes( "FIGHT!  1:23 left  -  50 m arena radius" ) );
	assert.ok( at( feed( { match: fight } ) ).includes( "Round 2" ) );
	const leashed = feed( { match: fight, leashForfeitAtMs: NOW + 4_000 } );
	assert.ok( at( leashed ).includes( "Back to center! Forfeit in 0:04" ) );
	const over = match( { phase: "over", phaseEndsAtMs: NOW - 1 } );
	assert.deepEqual( at( feed( { match: over } ) ), [] );
	const won = feed( { match: over, result: { outcome: "win", delta: 16, rating: 1016 }, resultRevision: 1 } );
	const card = pvpDuelOverlay( { screenWidth: 1024, feed: won, now: NOW, resultUntil: NOW + 1 } );
	assert.ok( card.some( op => op.kind === "image" && op.path.includes( "gil_win" ) ) );
	assert.ok( texts( card ).includes( "Rating +16  (1016)" ) );
	assert.deepEqual( at( won, NOW - 1 ), [] );
});

test("the PvP Kings window crowns the first place and pages", () => {
	const rows = [ 1, 2, 3, 4 ].map( rank => ({
		rank,
		name: "P" + rank,
		level: 80,
		rating: 1100 - rank,
		wins: 4,
		losses: 1
	}) );
	/** @type {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelBoard} */
	const board = { mode: 1, page: 0, pages: 2, total: 14, rows, own: rows[3] };
	const ops = pvpKingsView( { origin: [ 0, 0 ], board, mode: 1, page: 0 } );
	assert.ok( texts( ops ).includes( "PvP King" ) );
	assert.ok( texts( ops ).includes( "Page 1 / 2" ) );
	assert.ok( texts( ops ).includes( "80%" ) );
	assert.ok( buttons( ops ).includes( "pvp-duel-board-next" ) );
	assert.ok( !buttons( ops ).includes( "pvp-duel-board-previous" ) );
	const other = pvpKingsView( { origin: [ 0, 0 ], board, mode: 2, page: 0 } );
	assert.ok( texts( other ).includes( "Waiting for the shard's answer." ) );
});

test("every PvP Kings column stays inside the table's box", () => {
	const rows = [ { rank: 1, name: "LongestNameHere", level: 110, rating: 2222, wins: 999, losses: 999 } ];
	const board = { mode: 1, page: 1, pages: 2, total: 11, rows, own: rows[0] };
	const ops = /** @type {any[]} */ (pvpKingsView( {
		origin: [ 0, 0 ],
		board: /** @type {any} */ (board),
		mode: 1,
		page: 1
	} ));
	const header = ops.find( op => op.kind === "text" && op.value === "Win %" );
	const table = ops.find( op =>
		op.kind === "stretch" && op.rect[1] <= header.rect[1] && header.rect[1] < op.rect[1] + op.rect[3]
	);
	assert.ok( header && table );
	const right = table.rect[0] + table.rect[2] - TABLE_PADDING;
	const cells = ops.filter( op =>
		op.kind === "text" && op.rect[1] >= header.rect[1] && op.rect[1] < table.rect[1] + table.rect[3]
	);
	for ( const cell of cells ) assert.ok( cell.rect[0] + cell.rect[2] <= right, cell.value + " runs past the box" );
});

test("the HUD turns clicks into asks and keeps the status cadence", () => {
	const hud = createPvpDuelHud( ROW_ON );
	assert.deepEqual( hud.click( "pvp-duel-join:2", NOW ), { kind: "pvp-duel-join", mode: 2 } );
	assert.deepEqual( hud.click( "pvp-duel-leave", NOW ), { kind: "pvp-duel-leave" } );
	assert.deepEqual( hud.click( "pvp-duel-board-mode:2", NOW ), { kind: "pvp-duel-board", mode: 2, page: 0 } );
	assert.deepEqual( hud.click( "pvp-duel-board-next", NOW ), { kind: "pvp-duel-board", mode: 2, page: 1 } );
	assert.equal( hud.click( "pvp-duel-join:9", NOW ), null );
	const known = feed( { lobby: lobbyOf( 0, 0 ) } );
	assert.equal( hud.statusAsk( known, false, NOW ), null, "a known lobby asks nothing while the window is shut" );
	assert.deepEqual( hud.statusOpened( NOW ), { kind: "pvp-duel-status" } );
	// Between status asks the open window asks for the running matches
	// instead (pvp-duel-watch.test.mjs).
	assert.equal( hud.statusAsk( null, true, NOW + STATUS_MS - 1 )?.kind, "pvp-duel-matches" );
	assert.ok( hud.statusAsk( null, true, NOW + STATUS_MS ) );
	const queued = feed( { queue: { mode: 1, sinceMs: NOW, estimateMs: 0 } } );
	assert.ok( hud.statusAsk( queued, false, NOW + 2 * STATUS_MS ), "a queued player keeps the estimate fresh" );
	assert.equal( hud.statusAsk( known, false, NOW + 10 * STATUS_MS ), null );
	hud.noteFeed( feed( { result: { outcome: "loss", delta: -9, rating: 991 }, resultRevision: 1 } ), NOW );
	assert.ok( hud.state().resultUntil > NOW );
});

test("a board that shrank under the open window moves the pager to its last page", () => {
	const hud = createPvpDuelHud( ROW_ON );
	for ( let i = 0; i < 4; i++ ) hud.click( "pvp-duel-board-next", NOW );
	assert.equal( hud.state().boardPage, 4 );
	/** @type {import("../../src/engine/contracts/pvp-duel.ts").PvpDuelBoard} */
	const last = { mode: 1, page: 1, pages: 2, total: 14, rows: [], own: null };
	hud.noteFeed( feed( { board: last } ), NOW );
	assert.equal( hud.state().boardPage, 1 );
	assert.deepEqual( hud.click( "pvp-duel-board-previous", NOW ), { kind: "pvp-duel-board", mode: 1, page: 0 } );
});

test("the clock never reads negative", () => {
	assert.equal( clock( -5 ), "0:00" );
	assert.equal( clock( 61_001 ), "1:02" );
});

/*
================
lobbyOf

A lobby word: each mode's queue and the matches running.
================
*/
function lobbyOf( one, two, matches = 0 ) {
	return { queued: /** @type {[number, number]} */ ([ one, two ]), matches };
}

test("each mode's card counts the players queuing for it once the lobby is known", () => {
	const party = { size: 1, leader: false };
	const unknown = texts( pvpQueueView( { origin: [ 0, 0 ], feed: feed(), party, now: NOW } ) );
	assert.ok( !unknown.some( line => line.includes( "queuing" ) ), "no count before the lobby word" );
	const lobby = lobbyOf( 3, 0, 1 );
	const lines = texts( pvpQueueView( { origin: [ 0, 0 ], feed: feed( { lobby } ), party, now: NOW } ) );
	assert.ok( lines.includes( "3 players queuing" ), lines.join( "|" ) );
	assert.ok( lines.includes( "Nobody queuing" ), lines.join( "|" ) );
});

test("the icon's count pulse redraws once per step, only while anyone queues", () => {
	const hud = createPvpDuelHud( ROW_ON );
	const quiet = { pvpQueue: true, pvpDuel: feed( { lobby: lobbyOf( 0, 0, 0 ) } ) };
	assert.equal( hud.countPulse( quiet, NOW ), false, "nobody queues: no redraw" );
	const busy = { pvpQueue: true, pvpDuel: feed( { lobby: lobbyOf( 1, 2, 0 ) } ) };
	assert.equal( hud.countPulse( busy, NOW ), true, "a new step redraws" );
	assert.equal( hud.countPulse( busy, NOW + 1 ), false, "the same step does not" );
	assert.equal( hud.countPulse( busy, NOW + PULSE_STEP_MS ), true, "the next step does" );
	assert.equal( hud.countPulse( { pvpQueue: false, pvpDuel: busy.pvpDuel }, NOW + 2 * PULSE_STEP_MS ), false );
	assert.ok( pvpCountPulseAlpha( NOW ) > 0 && pvpCountPulseAlpha( NOW ) <= 1 );
});

test("until the shard's first lobby word the HUD asks for the status", () => {
	const hud = createPvpDuelHud( ROW_ON );
	assert.deepEqual( hud.statusAsk( null, false, NOW ), { kind: "pvp-duel-status" }, "a fresh entry asks" );
	const known = feed( { lobby: lobbyOf( 0, 0 ) } );
	assert.equal( hud.statusAsk( known, false, NOW + STATUS_MS ), null, "a known lobby needs no ask" );
});

test("the icon's count sits right-aligned in its bottom-right corner, one native digit each", () => {
	const icon = /** @type {[number, number, number, number]} */ ([ 100, 50, 32, 32 ]);
	const screen = /** @type {[number, number, number, number]} */ ([ 0, 0, 800, 600 ]);
	const quads = cornerCountQuads( 12, icon, screen, 0.5 );
	assert.equal( quads.length, 2 );
	const [ones, tens] = quads;
	assert.ok(
		ones.texture.includes( "item_number_2." ) && tens.texture.includes( "item_number_1." ),
		"the ones digit is drawn first"
	);
	assert.equal( ones.rect[0] + ones.rect[2], icon[0] + icon[2] - 1, "the right edge is one pixel in" );
	assert.equal( ones.rect[1] + ones.rect[3], icon[1] + icon[3] - 1, "the bottom edge is one pixel in" );
	assert.ok( tens.rect[0] < ones.rect[0] );
	assert.equal( ones.color[3], 0.5 );
	assert.equal( cornerCountQuads( 5000, icon, screen, 1 ).length, 3, "capped at 999" );
});

test("the timer plate's duel clock runs out with the phase, and not while the warmup is held", () => {
	const CLOCK = 5_000;
	assert.equal( pvpDuelClockEnd( feed( { match: match() } ), CLOCK, NOW ), CLOCK + 14_000 );
	assert.equal( pvpDuelClockEnd( feed( { match: match( { held: true, phaseEndsAtMs: NOW } ) } ), CLOCK, NOW ), 0 );
	assert.equal( pvpDuelClockEnd( feed(), CLOCK, NOW ), 0 );
});

test("an aborted first warmup never shows the draw badge", () => {
	const state = feed( {
		match: match( { phase: "over" } ),
		result: { outcome: "void", delta: 0, rating: 1000 },
		resultRevision: 1
	} );
	const card = pvpDuelOverlay( { screenWidth: 1024, feed: state, now: NOW, resultUntil: NOW + 1 } );
	assert.ok( texts( card ).includes( "Match cancelled" ) );
	assert.ok( texts( card ).includes( "Ratings unchanged" ) );
	assert.ok( !card.some( op => op.kind === "image" ) );
});

test("the queue pages each ladder independently and uses both halves of a Kings reply", () => {
	const hud = createPvpDuelHud( ROW_ON );
	const rows = Array.from( { length: 10 }, ( _, i ) => ({
		rank: i + 1,
		name: "Player" + (i + 1),
		level: 90,
		rating: 1200 - i,
		wins: 3,
		losses: 1
	}) );
	const board = { page: 0, pages: 2, total: 14, rows, own: rows[0] };
	const f = feed( { boards: { 1: { ...board, mode: 1 }, 2: { ...board, mode: 2, rows: [], total: 0 } } } );
	const draw = () =>
		pvpQueueView( {
			origin: [ 0, 0 ],
			feed: f,
			party: { size: 1, leader: false },
			now: NOW,
			rankPages: hud.rankPages
		} );
	hud.statusOpened( NOW );
	assert.deepEqual( hud.rankAsk( f, NOW ), { kind: "pvp-duel-board", mode: 1, page: 0 } );
	assert.deepEqual( hud.rankAsk( f, NOW ), { kind: "pvp-duel-board", mode: 2, page: 0 } );
	assert.ok( texts( draw() ).includes( "No ranked players yet" ) );
	assert.ok( buttons( draw() ).includes( "pvp-duel-rank-page:1:1" ) );
	hud.click( "pvp-duel-rank-page:1:1", NOW );
	assert.equal( hud.rankAsk( f, NOW ), null );
	assert.equal( hud.rankPages[2], 0 );
	assert.ok( texts( draw() ).includes( "Player6" ) );
	assert.ok( !texts( draw() ).includes( "Player1" ) );
	hud.click( "pvp-duel-rank-page:1:2", NOW );
	assert.deepEqual( hud.rankAsk( f, NOW ), { kind: "pvp-duel-board", mode: 1, page: 1 } );
	assert.ok( texts( draw() ).includes( "Loading rankings..." ) );
	hud.rankAsk( feed( { boards: { 1: { ...board, mode: 1, total: 4 } } } ), NOW );
	assert.equal( hud.rankPages[1], 0 );
});

test("only fighters see edge distance and the server warning takes priority", () => {
	const fight = match( { phase: "fight", phaseEndsAtMs: NOW + 80_000 } );
	const draw = ( watching = 0, leashForfeitAtMs = /** @type {number | null} */ (null) ) =>
		texts(
			pvpDuelOverlay( {
				screenWidth: 1024,
				pose: { regionId: 1, x: 400, z: 0 },
				feed: feed( { match: fight, watching, leashForfeitAtMs } ),
				now: NOW,
				resultUntil: 0
			} )
		).join( " " );
	assert.match( draw(), /10 m to edge/ );
	assert.doesNotMatch( draw( 42 ), /to edge/ );
	assert.match( draw( 0, NOW + 4000 ), /Forfeit in 0:04/ );
});
