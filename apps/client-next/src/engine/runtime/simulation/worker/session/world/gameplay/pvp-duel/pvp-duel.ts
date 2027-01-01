/*
===========================================================================

pvp-duel.ts - the ranked duel's events (port-only, custom)

SRO_PVP_QUEUE. The player's asks go out on 0x7FE1 (join, leave, status,
board); the server's answers and the match's news arrive on 0x3FE1 and
are decoded here into the feed the HUD draws (contracts/pvp-duel.ts).
A shard with the switch off answers nothing, so the feed stays
unavailable and the HUD shows nothing of the duel.

The layouts are the server's (apps/server/internal/game/item/wire/
pvpduel.go, frozen by its pvpduel_test.go), little-endian, kind first:

	status:  1, u8 queuedMode, u32 waitedMs, u32 estimateMs,
	         2 x (u16 rating, u32 wins, u32 losses, u32 rank)
	refusal: 2, u8 code
	duel:    3, u8 mode, u8 phase, u8 round, u8 ours, u8 theirs,
	         u32 phaseLeftMs, u16 region, f32 x, f32 z, u16 radius,
	         u8 count, count x (u8 side, u8 nameLength, name, u16 rating)
	leash:   4, u8 outside, u32 forfeitLeftMs
	result:  5, u8 outcome, i16 delta, u16 rating
	board:   6, u8 mode, u16 page, u16 pages, u32 total, u8 count,
	         count x row, u8 hasOwn, [row]
	row:     u32 rank, u8 nameLength, name, u16 level, u16 rating,
	         u32 wins, u32 losses
	lobby:   7, u16 queued1v1, u16 queued2v2, u16 matches
	matches: 8, u16 page, u16 pages, u8 count, count x (u32 id, u8 mode,
	         u8 phase, u8 round, u8 firstWins, u8 secondWins, u8 count,
	         count x fighter)
	watch:   9, u32 matchID (0: not watching)
	ready:   10, u8 mine, u8 ready, u8 fighters

The spectators' asks (matches 5, watch 6, unwatch 7) go out only from
the queue window's list, so a shard older than them never sees one.

A malformed frame is a protocol error, never a partial feed.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { WireFrame } from "@/engine/contracts/network";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import type {
	PvpDuelBoard,
	PvpDuelBoardRow,
	PvpDuelFeed,
	PvpDuelFighter,
	PvpDuelLive,
	PvpDuelLivePage,
	PvpDuelLobby,
	PvpDuelMatch,
	PvpDuelMode,
	PvpDuelPhase,
	PvpDuelQueue,
	PvpDuelReadyCount,
	PvpDuelResult,
	PvpDuelStanding
} from "@/engine/contracts/pvp-duel";

export const OP_PVP_DUEL_REQUEST = 0x7fe1;
export const OP_PVP_DUEL_EVENT = 0x3fe1;

// The request's commands.
export const PVP_DUEL_JOIN = 1;
export const PVP_DUEL_LEAVE = 2;
export const PVP_DUEL_STATUS = 3;
export const PVP_DUEL_BOARD = 4;
export const PVP_DUEL_MATCHES = 5;
export const PVP_DUEL_WATCH = 6;
export const PVP_DUEL_UNWATCH = 7;
// A fighter gives the match up; a shard older than it ignores the ask.
export const PVP_DUEL_SURRENDER = 8;
// A fighter is ready for the round.
export const PVP_DUEL_READY = 9;
// The status ask's flag for the lobby word (event 7). The shard sends
// the lobby only to askers that set it: a tab older than the lobby
// refuses the unknown event kind, which ends its session.
export const PVP_DUEL_STATUS_LOBBY = 1;
// Its flag for the ready count (event 10), sent to those alone likewise.
export const PVP_DUEL_STATUS_READY = 2;

// The event kinds.
const EVENT_STATUS = 1;
const EVENT_REFUSAL = 2;
const EVENT_DUEL = 3;
const EVENT_LEASH = 4;
const EVENT_RESULT = 5;
const EVENT_BOARD = 6;
const EVENT_LOBBY = 7;
const EVENT_MATCHES = 8;
const EVENT_WATCH = 9;
const EVENT_READY = 10;

// Byte sizes of the fixed parts.
const STATUS_BYTES = 10 + 2 * 14;
const DUEL_HEADER_BYTES = 22;
const METER_BYTES = 12, VITAL_BYTES = 8;
const LEASH_BYTES = 6;
const RESULT_BYTES = 6;
const LOBBY_BYTES = 7;
const BOARD_HEADER_BYTES = 11;
const MATCHES_HEADER_BYTES = 6;
// A live row's fixed head: id, mode, phase, round, both wins, count.
const LIVE_HEAD_BYTES = 10;
const WATCH_BYTES = 5;
const READY_BYTES = 4;
// A row's bytes after its name: level, rating, wins, losses.
const ROW_TAIL_BYTES = 12;

// The wire's phase byte (1..4) and outcome byte (0..2).
const PHASES: readonly (PvpDuelPhase | undefined)[] = [ undefined, "countdown", "fight", "reset", "over" ];
const OUTCOMES: readonly PvpDuelResult["outcome"][] = [ "loss", "win", "void" ];

// The server's refusal codes (wire/pvpduel.go) as the banner says them.
export const PVP_DUEL_REFUSALS: Readonly<Record<number, string>> = {
	1: "You cannot queue now: dead, trading, in a stall, an event, an instance or mounted.",
	2: "You must be level 20 or higher to queue for PvP.",
	3: "Take off your job suit to queue for PvP.",
	4: "You are already in the PvP queue.",
	5: "2v2 needs a party of exactly two.",
	6: "Only the party leader can queue for 2v2.",
	7: "Your partner cannot queue right now.",
	8: "You were not ready when your match was found and left the queue.",
	9: "Your opponent was not ready. You are back in the queue.",
	10: "Your party changed. You left the 2v2 queue.",
	11: "You cannot leave a PvP match that way.",
	12: "Take off your PvP cape to queue for PvP.",
	13: "That match is already over."
};
// The first side's and the second side's names in a spectator's
// banner (the blue dragon and red tiger. The two asset filenames have inverted colours).
const FIRST_SIDE = "Blue", SECOND_SIDE = "Red";
const REFUSAL_FALLBACK = "The PvP queue refused that.";

const UNRATED: PvpDuelStanding = { rating: 0, wins: 0, losses: 0, rank: 0 };

const names = new TextDecoder( "utf-8", { fatal: true } );

/*
================
pvpDuelMode
================
*/
function pvpDuelMode( byte: number ): PvpDuelMode {
	if ( byte !== 1 && byte !== 2 ) throw new Error( "Invalid pvp duel mode" );
	return byte;
}

/*
================
readName

A length-prefixed UTF-8 name at `at`, and the offset past it.
================
*/
function readName( p: Uint8Array, at: number ): readonly [string, number] {
	if ( at + 1 > p.length ) throw new Error( "Truncated pvp duel name" );
	const length = p[at]!;
	if ( at + 1 + length > p.length ) throw new Error( "Truncated pvp duel name" );
	return [ names.decode( p.subarray( at + 1, at + 1 + length ) ), at + 1 + length ];
}

/*
================
readRow
================
*/
function readRow( p: Uint8Array, v: DataView, at: number ): readonly [PvpDuelBoardRow, number] {
	if ( at + 4 > p.length ) throw new Error( "Truncated pvp duel row" );
	const rank = v.getUint32( at, true );
	const [name, next] = readName( p, at + 4 );
	if ( next + ROW_TAIL_BYTES > p.length ) throw new Error( "Truncated pvp duel row" );
	const row = {
		rank,
		name,
		level: v.getUint16( next, true ),
		rating: v.getUint16( next + 2, true ),
		wins: v.getUint32( next + 4, true ),
		losses: v.getUint32( next + 8, true )
	};
	return [ row, next + ROW_TAIL_BYTES ];
}

/*
================
readStanding
================
*/
function readStanding( v: DataView, at: number ): PvpDuelStanding {
	return {
		rating: v.getUint16( at, true ),
		wins: v.getUint32( at + 2, true ),
		losses: v.getUint32( at + 6, true ),
		rank: v.getUint32( at + 10, true )
	};
}

/*
================
readFighters
================
*/
function readFighters( p: Uint8Array, v: DataView, at: number, count: number ): readonly [PvpDuelFighter[], number] {
	const fighters: PvpDuelFighter[] = [];
	for ( let i = 0; i < count; i++ ) {
		if ( at + 1 > p.length ) throw new Error( "Truncated pvp duel fighter" );
		const ours = p[at] === 0;
		const [name, next] = readName( p, at + 1 );
		if ( next + 2 > p.length ) throw new Error( "Truncated pvp duel fighter" );
		fighters.push( { ours, name, rating: v.getUint16( next, true ) } );
		at = next + 2;
	}
	return [ fighters, at ];
}

/*
================
decodeLivePage

One page of the running matches (event 8).
================
*/
function decodeLivePage( p: Uint8Array, v: DataView ): PvpDuelLivePage {
	if ( p.length < MATCHES_HEADER_BYTES ) throw new Error( "Truncated pvp duel matches" );
	const matches: PvpDuelLive[] = [];
	let at = MATCHES_HEADER_BYTES;
	for ( let i = 0; i < p[5]!; i++ ) {
		if ( at + LIVE_HEAD_BYTES > p.length ) throw new Error( "Truncated pvp duel match" );
		const phase = PHASES[p[at + 5]!];
		if ( phase === undefined ) throw new Error( "Invalid pvp duel phase" );
		const [fighters, next] = readFighters( p, v, at + LIVE_HEAD_BYTES, p[at + 9]! );
		matches.push( {
			id: v.getUint32( at, true ),
			mode: pvpDuelMode( p[at + 4]! ),
			phase,
			round: p[at + 6]!,
			wins: [ p[at + 7]!, p[at + 8]! ],
			fighters
		} );
		at = next;
	}
	if ( at !== p.length ) throw new Error( "Invalid pvp duel matches tail" );
	return { page: v.getUint16( 1, true ), pages: v.getUint16( 3, true ), matches };
}

/*
================
decodeMatch
================
*/
function decodeMatch( p: Uint8Array, v: DataView, nowMs: number ): PvpDuelMatch {
	if ( p.length < DUEL_HEADER_BYTES ) throw new Error( "Truncated pvp duel state" );
	const phase = PHASES[p[2]!];
	if ( phase === undefined ) throw new Error( "Invalid pvp duel phase" );
	const [fighters, end] = readFighters( p, v, DUEL_HEADER_BYTES + 1, p[DUEL_HEADER_BYTES] ?? 0 );
	const tail = p.length - end;
	if ( tail && tail !== METER_BYTES && tail !== METER_BYTES + fighters.length * VITAL_BYTES ) {
		throw new Error( "Invalid pvp duel tail" );
	}
	const meter: PvpDuelMatch["meter"] = tail ?
		{
			damage: [ v.getUint32( end, true ), v.getUint32( end + 4, true ) ],
			hp: [ v.getUint16( end + 8, true ), v.getUint16( end + 10, true ) ]
		} :
		undefined;
	if ( tail > METER_BYTES ) {
		fighters.forEach( ( f, i ) => {
			const at = end + METER_BYTES + i * VITAL_BYTES;
			fighters[i] = { ...f, hp: v.getUint32( at, true ), maxHp: v.getUint32( at + 4, true ) };
		} );
	}
	return {
		mode: pvpDuelMode( p[1]! ),
		phase,
		round: p[3]!,
		ours: p[4]!,
		theirs: p[5]!,
		phaseEndsAtMs: nowMs + v.getUint32( 6, true ),
		held: phase === "countdown" && v.getUint32( 6, true ) === 0,
		region: v.getUint16( 10, true ),
		x: v.getFloat32( 12, true ),
		z: v.getFloat32( 16, true ),
		radius: v.getUint16( 20, true ),
		...(meter ? { meter } : {}),
		fighters
	};
}

/*
================
decodeBoard
================
*/
function decodeBoard( p: Uint8Array, v: DataView ): PvpDuelBoard {
	if ( p.length < BOARD_HEADER_BYTES ) throw new Error( "Truncated pvp duel board" );
	const rows: PvpDuelBoardRow[] = [];
	let at = BOARD_HEADER_BYTES;
	for ( let i = 0; i < p[10]!; i++ ) {
		const [row, next] = readRow( p, v, at );
		rows.push( row );
		at = next;
	}
	if ( at + 1 > p.length ) throw new Error( "Truncated pvp duel board" );
	let own: PvpDuelBoardRow | null = null;
	if ( p[at] === 1 ) [own, at] = readRow( p, v, at + 1 );
	else at += 1;
	if ( at !== p.length ) throw new Error( "Invalid pvp duel board tail" );
	return {
		mode: pvpDuelMode( p[1]! ),
		page: v.getUint16( 2, true ),
		pages: v.getUint16( 4, true ),
		total: v.getUint32( 6, true ),
		rows,
		own
	};
}

/*
================
pvpDuelRequest

One 0x7FE1 body: a command and its arguments. A status ask always
asks for the lobby and the ready count as well.
================
*/
export function pvpDuelRequest( command: number, mode = 0, page = 0 ): Uint8Array {
	if ( command === PVP_DUEL_JOIN ) return new Uint8Array( [ command, mode ] );
	if ( command === PVP_DUEL_BOARD ) return new Uint8Array( [ command, mode, page & 0xff, page >> 8 & 0xff ] );
	if ( command === PVP_DUEL_STATUS ) {
		return new Uint8Array( [ command, PVP_DUEL_STATUS_LOBBY | PVP_DUEL_STATUS_READY ] );
	}
	if ( command === PVP_DUEL_MATCHES ) return new Uint8Array( [ command, page & 0xff, page >> 8 & 0xff ] );
	return new Uint8Array( [ command ] );
}

/*
================
pvpDuelWatchRequest

The watch ask's body: the command and the match id.
================
*/
export function pvpDuelWatchRequest( id: number ): Uint8Array {
	const body = new Uint8Array( WATCH_BYTES );
	body[0] = PVP_DUEL_WATCH;
	new DataView( body.buffer ).setUint32( 1, id, true );
	return body;
}

/*
================
PvpDuelCommand

The gameplay commands this owner sends.
================
*/
export type PvpDuelCommand = Extract<
	GameplayCommand,
	{
		kind:
			| "pvp-duel-join"
			| "pvp-duel-leave"
			| "pvp-duel-status"
			| "pvp-duel-board"
			| "pvp-duel-matches"
			| "pvp-duel-watch"
			| "pvp-duel-unwatch"
			| "pvp-duel-surrender"
			| "pvp-duel-ready";
	}
>;

/*
================
pvpDuelCommandBody

The 0x7FE1 body of one gameplay command.
================
*/
export function pvpDuelCommandBody( command: PvpDuelCommand ): Uint8Array {
	if ( command.kind === "pvp-duel-join" ) return pvpDuelRequest( PVP_DUEL_JOIN, command.mode );
	if ( command.kind === "pvp-duel-leave" ) return pvpDuelRequest( PVP_DUEL_LEAVE );
	if ( command.kind === "pvp-duel-board" ) return pvpDuelRequest( PVP_DUEL_BOARD, command.mode, command.page );
	if ( command.kind === "pvp-duel-matches" ) return pvpDuelRequest( PVP_DUEL_MATCHES, 0, command.page );
	if ( command.kind === "pvp-duel-watch" ) return pvpDuelWatchRequest( command.id );
	if ( command.kind === "pvp-duel-unwatch" ) return pvpDuelRequest( PVP_DUEL_UNWATCH );
	if ( command.kind === "pvp-duel-surrender" ) return pvpDuelRequest( PVP_DUEL_SURRENDER );
	if ( command.kind === "pvp-duel-ready" ) return pvpDuelRequest( PVP_DUEL_READY );
	return pvpDuelRequest( PVP_DUEL_STATUS );
}

/*
================
readyDuelRequest

The server refuses requests before scene entry. Hold one refresh per
view in the scene's outbox. Never replay a queue or spectator action
after a teleport, when its target or the player's state may have changed.
================
*/
export function readyDuelRequest(
	command: PvpDuelCommand,
	live: boolean,
	outbox: { frame: WireFrame; tracked: boolean; }[]
): WireFrame | null {
	const frame = { opcode: OP_PVP_DUEL_REQUEST, payload: pvpDuelCommandBody( command ) };
	if ( live ) return frame;
	if (
		command.kind !== "pvp-duel-status" && command.kind !== "pvp-duel-board" && command.kind !== "pvp-duel-matches"
	) {
		return null;
	}
	// The two boards page independently. For matches the second byte
	// is part of the page number, so each turn replaces the last one.
	const held = outbox.find( row =>
		row.frame.opcode === frame.opcode && row.frame.payload[0] === frame.payload[0] &&
		(command.kind !== "pvp-duel-board" || row.frame.payload[1] === command.mode)
	);
	if ( held ) held.frame = frame;
	else outbox.push( { frame, tracked: true } );
	return null;
}

/*
================
createPvpDuel

The feed's owner. Each event is read against the wall clock at its
arrival (receive's nowMs), which the HUD counts down against.
================
*/
export function createPvpDuel() {
	let skillsDue = false;
	let available = false;
	let standings: readonly [PvpDuelStanding, PvpDuelStanding] = [ UNRATED, UNRATED ];
	let queue: PvpDuelQueue | null = null;
	let match: PvpDuelMatch | null = null;
	let leashForfeitAtMs: number | null = null;
	let ready: PvpDuelReadyCount | null = null;
	let result: PvpDuelResult | null = null;
	let resultRevision = 0;
	let board: PvpDuelBoard | null = null;
	// Both replies can arrive within a single frame. Keep one page per mode.
	let boards: Partial<Record<PvpDuelMode, PvpDuelBoard>> = {};
	let lobby: PvpDuelLobby | null = null;
	let live: PvpDuelLivePage | null = null;
	let watching = 0;
	// Banner lines waiting for the gameplay owner (takeNotices).
	let pending: SystemNotice[] = [];
	// Never reset: the HUD reacts to a rise, so a revision restarting
	// after a teleport would hide a later event.
	let revision = 0;

	/*
================
say

One top-center banner line (a port-only notice: no key, its own text).
================
	*/
	function say( text: string ) {
		pending.push( { key: "", value: 0, text, notificationBanner: true, bannerOnly: true } );
	}

	/*
================
announce

The banner for a match state, against the state before it.
================
	*/
	function announce( before: PvpDuelMatch | null, after: PvpDuelMatch ) {
		if ( watching ) {
			announceWatched( before, after );
			return;
		}
		const fresh = !before || before.phase === "over";
		// Only the live overlay owns the timer. A late snapshot contains
		// remaining time, never the duration of protection or the next round.
		if ( after.phase === "countdown" && (fresh || before?.held || before?.phase === "reset") ) {
			if ( after.held && !fresh ) return;
			say(
				after.held ?
					"Match found! Waiting for both fighters." :
					"Round " + after.round + " - buff up until Fight!"
			);
			return;
		}
		if ( after.phase === "fight" && before?.phase !== "fight" ) {
			say( "Round " + after.round + " - fight!" );
			return;
		}
		if ( after.phase !== "reset" || before?.phase !== "fight" ) return;
		if ( after.ours > before.ours ) say( "You won round " + before.round + "." );
		else if ( after.theirs > before.theirs ) say( "You lost round " + before.round + "." );
		// A timeout with equal health or a double fall: a draw, fought again
		// (owner, 2026-12-12: an untouched round "didn't say draw").
		else say( "Round " + before.round + " is a draw. Fight it again!" );
	}

	/*
================
announceWatched

A spectator's banner: the rounds as the sides' colours say them, no
"you" and no warmup's buff call.
================
	*/
	function announceWatched( before: PvpDuelMatch | null, after: PvpDuelMatch ) {
		if ( after.phase === "fight" && before?.phase !== "fight" ) {
			say( "Round " + after.round + " - fight!" );
			return;
		}
		if ( after.phase !== "reset" || before?.phase !== "fight" ) return;
		if ( after.ours > before.ours ) say( FIRST_SIDE + " takes round " + before.round + "." );
		else if ( after.theirs > before.theirs ) say( SECOND_SIDE + " takes round " + before.round + "." );
		else say( "Round " + before.round + " is a draw." );
	}

	/*
================
watchWord

The match the player spectates now (event 9). Its end takes the
watched match out of the feed.
================
	*/
	function watchWord( p: Uint8Array, v: DataView ) {
		if ( p.length !== WATCH_BYTES ) throw new Error( "Invalid pvp duel watch" );
		const id = v.getUint32( 1, true );
		if ( id ) say( "Spectating. W A S D to fly, E up, Ctrl or Q down, Shift faster, drag to look." );
		else if ( watching ) say( "You stopped spectating." );
		watching = id;
		if ( id ) return;
		match = null;
		leashForfeitAtMs = null;
	}

	/*
================
status
================
	*/
	function status( p: Uint8Array, v: DataView, nowMs: number ) {
		if ( p.length !== STATUS_BYTES ) throw new Error( "Invalid pvp duel status" );
		available = true;
		standings = [ readStanding( v, 10 ), readStanding( v, 24 ) ];
		const mode = p[1]!;
		queue = mode === 0 ?
			null :
			{ mode: pvpDuelMode( mode ), sinceMs: nowMs - v.getUint32( 2, true ), estimateMs: v.getUint32( 6, true ) };
	}

	/*
================
duel

A match's state; any state ends the queue. An over match stays in the
feed: the HUD stops drawing it when its verdict window ends.
================
	*/
	function duel( p: Uint8Array, v: DataView, nowMs: number ) {
		const before = match;
		match = decodeMatch( p, v, nowMs );
		if ( !watching && before?.phase === "reset" && match.phase === "countdown" && match.round === before.round ) {
			skillsDue = true;
		}
		queue = null;
		announce( before, match );
		if ( match.phase === "countdown" && match.round === 1 ) result = null;
		if ( match.phase === "over" ) leashForfeitAtMs = null;
		// A count belongs to one warmup.
		if ( match.phase !== "countdown" || match.round !== before?.round ) ready = null;
	}

	/*
================
leash
================
	*/
	function leash( p: Uint8Array, v: DataView, nowMs: number ) {
		if ( p.length !== LEASH_BYTES ) throw new Error( "Invalid pvp duel leash" );
		const outside = p[1] === 1;
		if ( outside && leashForfeitAtMs === null ) say( "Return to the fight or you forfeit!" );
		leashForfeitAtMs = outside ? nowMs + v.getUint32( 2, true ) : null;
	}

	/*
================
verdict
================
	*/
	function verdict( p: Uint8Array, v: DataView ) {
		if ( p.length !== RESULT_BYTES ) throw new Error( "Invalid pvp duel result" );
		const outcome = OUTCOMES[p[1]!];
		if ( outcome === undefined ) throw new Error( "Invalid pvp duel outcome" );
		result = { outcome, delta: v.getInt16( 2, true ), rating: v.getUint16( 4, true ) };
		resultRevision++;
		if ( outcome === "void" ) {
			say( match?.round === 1 ? "Match cancelled. Ratings unchanged." : "Draw! Ratings are unchanged." );
		} else say( (outcome === "win" ? "Victory! " : "Defeat. ") + "Your rating is now " + result.rating + "." );
	}

	/*
================
readyWord

How many fighters are ready in this warmup (event 10).
================
	*/
	function readyWord( p: Uint8Array ) {
		if ( p.length !== READY_BYTES ) throw new Error( "Invalid pvp duel ready count" );
		ready = { mine: p[1] === 1, ready: p[2]!, fighters: p[3]! };
	}

	/*
================
lobbyWord

The division's queue at a glance; a shard that speaks it runs the
queue, so the feed becomes available.
================
	*/
	function lobbyWord( p: Uint8Array, v: DataView ) {
		if ( p.length !== LOBBY_BYTES ) throw new Error( "Invalid pvp duel lobby" );
		available = true;
		lobby = { queued: [ v.getUint16( 1, true ), v.getUint16( 3, true ) ], matches: v.getUint16( 5, true ) };
	}

	/*
================
refusal
================
	*/
	function refusal( p: Uint8Array ) {
		if ( p.length !== 2 ) throw new Error( "Invalid pvp duel refusal" );
		say( PVP_DUEL_REFUSALS[p[1]!] ?? REFUSAL_FALLBACK );
	}

	return {
		/*
================
receive

Consumes a duel event, read against nowMs (the wall clock); false for
any other opcode.
================
		*/
		receive( frame: WireFrame, nowMs = Date.now() ): boolean {
			if ( frame.opcode !== OP_PVP_DUEL_EVENT ) return false;
			const p = frame.payload, v = new DataView( p.buffer, p.byteOffset, p.byteLength );
			if ( p.length < 1 ) throw new Error( "Truncated pvp duel event" );
			const kind = p[0];
			if ( kind === EVENT_STATUS ) status( p, v, nowMs );
			else if ( kind === EVENT_REFUSAL ) refusal( p );
			else if ( kind === EVENT_DUEL ) duel( p, v, nowMs );
			else if ( kind === EVENT_LEASH ) leash( p, v, nowMs );
			else if ( kind === EVENT_RESULT ) verdict( p, v );
			else if ( kind === EVENT_BOARD ) {
				board = decodeBoard( p, v );
				boards = { ...boards, [board.mode]: board };
			} else if ( kind === EVENT_LOBBY ) lobbyWord( p, v );
			else if ( kind === EVENT_MATCHES ) live = decodeLivePage( p, v );
			else if ( kind === EVENT_WATCH ) watchWord( p, v );
			else if ( kind === EVENT_READY ) readyWord( p );
			else throw new Error( "Invalid pvp duel event" );
			revision++;
			return true;
		},
		/*
================
current

The feed, or null before the shard ever answered.
================
		*/
		current(): PvpDuelFeed | null {
			if ( !available ) return null;
			return {
				available,
				standings,
				queue,
				match,
				leashForfeitAtMs,
				ready,
				result,
				resultRevision,
				board,
				boards,
				lobby,
				live,
				watching,
				revision
			};
		},
		/*
================
takeNotices

The banner lines since the last take.
================
		*/
		takeSkillReset() {
			const due = skillsDue;
			skillsDue = false;
			return due;
		},
		takeNotices(): readonly SystemNotice[] {
			const taken = pending;
			pending = [];
			return taken;
		},
		/*
================
clear

A new character: everything goes, the revision stays (see above).
================
		*/
		clear() {
			skillsDue = false;
			available = false;
			standings = [ UNRATED, UNRATED ];
			queue = null;
			match = null;
			result = null;
			board = null;
			boards = {};
			lobby = null;
			live = null;
			watching = 0;
			leashForfeitAtMs = null;
			ready = null;
			pending = [];
			revision++;
		}
	};
}
