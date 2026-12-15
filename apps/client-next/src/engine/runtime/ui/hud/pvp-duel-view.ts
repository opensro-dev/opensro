/*
===========================================================================

pvp-duel-view.ts - the ranked duel's windows and overlay as draw operations

Port-only, custom (server SRO_PVP_QUEUE; Experimental row "PvP queue").
Turns the duel feed (contracts/pvp-duel.ts) and the HUD's choices
(hud/pvp-duel-hud.ts) into the Battle Arena windows' op shapes
(hud/battle-arena-view.ts), whose painter ui.ts shares; ui.ts owns
nothing else of them. Three pictures:

  - the queue window: two mode cards (1v1, 2v2) with the player's
    rating, record and place, and one Find Match / Leave Queue button
    each; 2v2 names why it cannot start unless the player leads a party
    of exactly two; a third column pages the running matches, and a
    click on one watches it (owner, 2026-12-12);
  - the PvP Kings window: mode tabs, a podium for the board's top three
    (the first crowned "PvP King"), the page's table and the player's
    own row pinned under it, and a pager;
  - the top-center overlay: the queue pill (time waited, the estimate,
    Leave), and in a match the round and score, the phase line (the
    protected countdown, the fight, the reset), the leash warning and
    the verdict card; a spectator's Stop watching button under it.

Every picture is native art the arena family already ships: the msgbox2
frame over com_bg_tile_b, com_blacksquare_ boxes, com_mid_button02, the
arena's small digits and team marks, and its verdict pictures.

===========================================================================
*/
import { emblem, type Mark, JADE, SKY, INK, STRIPE } from "@/engine/foundation/ui/board-art";
import { planarDistance, sameCoordinateSpace, type RegionXZ } from "@/engine/foundation/world/world-space";
import type { UiRect } from "@/engine/contracts/ui";
import type {
	PvpDuelBoard,
	PvpDuelBoardRow,
	PvpDuelFeed,
	PvpDuelLive,
	PvpDuelMatch,
	PvpDuelMode,
	PvpDuelResult,
	PvpDuelStanding
} from "@/engine/contracts/pvp-duel";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { PVP_DUEL_OUR_MARK, PVP_DUEL_THEIR_MARK } from "@/engine/foundation/ui/overhead-layout";
import {
	BOARD_ROWS,
	PVP_RANK_PAGE_ID,
	QUEUE_RANK_ROWS,
	PVP_BOARD_MODE_ID,
	PVP_BOARD_NEXT_ID,
	PVP_BOARD_PREVIOUS_ID,
	PVP_JOIN_ID,
	PVP_LEAVE_ID,
	PVP_LIVE_NEXT_ID,
	PVP_LIVE_PREVIOUS_ID,
	PVP_LIVE_ROW_ID,
	PVP_PILL_LEAVE_ID,
	PVP_UNWATCH_ID
} from "@/engine/foundation/gameplay/pvp-duel";

type Color = readonly [number, number, number, number];

/*
================
PvpDuelOp

One draw operation, in screen pixels: the Battle Arena windows' shapes.
================
*/
export type PvpDuelOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "frame"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "stretch"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly texture: string;
		readonly color: Color;
		readonly selected: boolean;
	};

// The arena family's art (hud/battle-arena-view.ts).
const ART = "Media/interface/";
const MESSAGE_FRAME = ART + "messagebox/msgbox2_window_";
const BLACK_SQUARE = ART + "ifcommon/com_blacksquare_";
const TILE_B = nativeImage( ART + "ifcommon/bg_tile/com_bg_tile_b.ddj" );
const BUTTON = nativeImage( ART + "ifcommon/com_mid_button02.ddj" );
const SMALL_DIGIT = ART + "guild/gil_small_count_";
const SMALL_COLON = nativeImage( ART + "guild/gil_small_count.ddj" );
const OUR_MARK = nativeImage( PVP_DUEL_OUR_MARK );
const THEIR_MARK = nativeImage( PVP_DUEL_THEIR_MARK );
const VERDICT_WIN = nativeImage( ART + "guild/gil_win.ddj" );
const VERDICT_LOSE = nativeImage( ART + "guild/gil_lose.ddj" );
const VERDICT_DRAW = nativeImage( ART + "guild/gil_draw.ddj" );

const WHITE: Color = [ 1, 1, 1, 1 ];
const GREY: Color = [ 0.7, 0.7, 0.7, 1 ];
const GOLD: Color = [ 1, 222 / 255, 0, 1 ];
const SILVER: Color = [ 0.82, 0.86, 0.92, 1 ];
const BRONZE: Color = [ 0.86, 0.56, 0.3, 1 ];
const GREEN: Color = [ 0.45, 1, 0.45, 1 ];
const RED: Color = [ 1, 0.35, 0.3, 1 ];
const SHADE: Color = [ 0, 0, 0, 0.55 ];
const HIGHLIGHT: Color = [ 1, 222 / 255, 0, 0.14 ];
const PODIUM_COLORS = [ GOLD, SILVER, BRONZE ] as const;

// The windows' title line (the arena's msgbox2 title).
const TITLE_LEFT = 10, TITLE_TOP = 11, TITLE_HEIGHT = 12;
const BODY_INSET = 16, BODY_TOP = 36;
const LINE = 18;
const BUTTON_HEIGHT = 24;

// The queue window: two cards side by side, then the running matches.
export const PVP_QUEUE_WIDTH = 708;
export const PVP_QUEUE_HEIGHT = 434;
const RANK_TOP = 222, RANK_HEIGHT = 162, RANK_HEADER = 28, RANK_LINE = 20;
const UNITS_PER_METRE = 10, EDGE_WARNING_METRES = 15;
const CARD_WIDTH = 196, CARD_HEIGHT = 172, CARD_GAP = 16;
const CARD_BUTTON_WIDTH = 150;
// A card's lines from its top: the mode's name, how many queue for it
// (the lobby word; owner, 2026-12-12), the standing's three lines, and
// why 2v2 cannot start.
const CARD_TITLE_Y = 8, CARD_COUNT_Y = 26, CARD_STANDING_Y = 46, CARD_BLOCK_Y = 106;
// The running matches' column: its width, its rows from the column's
// top (pitch and height), the pager's line and the pager buttons' width.
const LIVE_WIDTH = 252;
const LIVE_ROWS_Y = 28, LIVE_ROW_PITCH = 22, LIVE_ROW_HEIGHT = 20, LIVE_ROW_INSET = 8;
const LIVE_PAGE_ROWS = 5;
const LIVE_PAGER_Y = 144, LIVE_PAGER_HEIGHT = 20, LIVE_PAGER_WIDTH = 28;

// The PvP Kings window: tabs, the podium, ten rows, the own row, the pager.
export const PVP_KINGS_WIDTH = 520;
export const PVP_KINGS_HEIGHT = 476;
const TAB_WIDTH = 96;
const PODIUM_TOP = 70, PODIUM_HEIGHT = 74, PODIUM_WIDTH = 150, PODIUM_RISE = 12;
const TABLE_TOP = 158;
const ROW_PITCH = 20;
const PAGE_ROWS = BOARD_ROWS;
const PODIUM_PLACES = 3;
// [left, width, hAlign] of rank, name, level, rating, record and win rate,
// from the table's left; the last ends 12 px inside the table's 488 so
// the right-aligned rate stays off the box's edge (owner, 2026-12-12).
const COLUMNS = [
	[ 4, 36, 0 ],
	[ 44, 170, 0 ],
	[ 218, 44, 2 ],
	[ 268, 56, 2 ],
	[ 330, 76, 2 ],
	[ 412, 64, 2 ]
] as const;

// The overlay: a pill at the screen's top center.
const METER_HEIGHT = 38;
const DUEL_BLUE: Color = [ 0.48, 0.82, 1, 1 ];
const PILL_TOP = 6;
const PILL_WIDTH = 320, PILL_HEIGHT = 50;
const PILL_BUTTON_WIDTH = 64;
// A spectator's Stop watching button, under the pill.
const UNWATCH_WIDTH = 120;
const SCORE_DIGIT_SIZE = [ 12, 24 ] as const;
const MARK_SIZE = 19;
const VERDICT_SIZE = [ 181, 40 ] as const;
// The verdict card's art from the pill's top, and its rating line under it.
const VERDICT_INSET = 4, VERDICT_LINE_GAP = 2;
// The gap between the overlay and the target window it pushes down.
const OVERLAY_GAP = 4;

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const PERCENT = 100;

const MODE_NAMES: Readonly<Record<PvpDuelMode, string>> = { 1: "1 vs 1", 2: "2 vs 2" };
const MODES: readonly PvpDuelMode[] = [ 1, 2 ];

/*
================
clock

Milliseconds as m:ss, never negative.
================
*/
export function clock( ms: number ): string {
	const seconds = Math.max( 0, Math.ceil( ms / MS_PER_SECOND ) );
	const rest = seconds % SECONDS_PER_MINUTE;
	return Math.floor( seconds / SECONDS_PER_MINUTE ) + ":" + (rest < 10 ? "0" : "") + rest;
}

/*
================
pvpDuelLiveMatch

The feed's match while it stands: an over match past its end is gone
(the server sent everyone home).
================
*/
export function pvpDuelLiveMatch( feed: PvpDuelFeed | null | undefined, now: number ): PvpDuelMatch | null {
	const match = feed?.match ?? null;
	if ( !match || (match.phase === "over" && match.phaseEndsAtMs <= now) ) return null;
	return match;
}

/*
================
pvpDuelClockEnd

Where the timer plate's duel clock runs out on the simulation clock
(clock is that clock now), or 0 for no clock: no match, or a warmup
held for both arrivals.
================
*/
export function pvpDuelClockEnd( feed: PvpDuelFeed | null | undefined, clock: number, now: number ): number {
	const match = pvpDuelLiveMatch( feed, now );
	if ( !match || match.held ) return 0;
	return clock + match.phaseEndsAtMs - now;
}

/*
================
winRate
================
*/
function winRate( wins: number, losses: number ): string {
	const games = wins + losses;
	return games ? Math.round( wins * PERCENT / games ) + "%" : "-";
}

/*
================
opsBuilder

The shared op helpers, at an origin.
================
*/
function opsBuilder( ox: number, oy: number ) {
	const ops: PvpDuelOp[] = [];
	const at = ( r: UiRect ): UiRect => [ ox + r[0], oy + r[1], r[2], r[3] ];
	return {
		ops,
		mark( name: Mark, x: number, y: number, color: Color ) {
			ops.push( ...emblem( name, ox + x, oy + y, color, 2 ) );
		},
		text( value: string, r: UiRect, color: Color = WHITE, hAlign = 0, vAlign = 1 ) {
			ops.push( { kind: "text", value, rect: at( r ), color, hAlign, vAlign } );
		},
		button( id: string, label: string, r: UiRect, selected = false ) {
			ops.push( { kind: "button", id, label, rect: at( r ), texture: BUTTON, color: WHITE, selected } );
			ops.push( {
				kind: "text",
				value: label,
				rect: at( r ),
				color: selected ? GOLD : WHITE,
				hAlign: 1,
				vAlign: 1
			} );
		},
		box( r: UiRect ) {
			ops.push( { kind: "stretch", prefix: BLACK_SQUARE, rect: at( r ) } );
		},
		fill( r: UiRect, color: Color ) {
			ops.push( { kind: "rect", rect: at( r ), color } );
		},
		image( path: string, r: UiRect ) {
			ops.push( { kind: "image", path, rect: at( r ) } );
		},
		window( title: string, width: number, height: number ) {
			ops.push( { kind: "tile", path: TILE_B, rect: at( [ 5, 34, width - 10, height - 40 ] ) } );
			ops.push( { kind: "frame", prefix: MESSAGE_FRAME, rect: [ ox, oy, width, height ] } );
			ops.push( {
				kind: "text",
				value: title,
				rect: at( [ TITLE_LEFT, TITLE_TOP, width - 2 * TITLE_LEFT, TITLE_HEIGHT ] ),
				color: WHITE,
				hAlign: 1,
				vAlign: 0
			} );
		}
	};
}

// ============================================================================

/*
================
pvpPanelRect

What the queue window draws: where it sits, the feed (null until the
status answer arrives) and the player's party (its size counting the
player, and whether the player leads it).
================
*/
export function pvpPanelRect( panel: "queue" | "kings", w: number, h: number ): UiRect {
	const width = panel === "queue" ? PVP_QUEUE_WIDTH : PVP_KINGS_WIDTH;
	const height = panel === "queue" ? PVP_QUEUE_HEIGHT : PVP_KINGS_HEIGHT;
	return [ Math.max( 0, (w - width) / 2 ), Math.max( 0, (h - height) / 3 ), width, height ];
}

export interface PvpQueueViewInput {
	readonly rankPages?: Readonly<Record<PvpDuelMode, number>>;
	readonly origin: readonly [number, number];
	readonly feed: PvpDuelFeed | null;
	readonly party: { readonly size: number; readonly leader: boolean; };
	readonly now: number;
}

/*
================
queueRankCard

Each ten-row Kings page supplies two five-row views for its mode.
================
*/
function queueRankCard(
	b: ReturnType<typeof opsBuilder>,
	left: number,
	mode: PvpDuelMode,
	board: PvpDuelBoard | undefined,
	page: number
) {
	const color = mode === 1 ? GOLD : SKY;
	b.box( [ left, RANK_TOP, CARD_WIDTH, RANK_HEIGHT ] );
	b.fill( [ left + 4, RANK_TOP + 4, CARD_WIDTH - 8, RANK_HEADER - 6 ], INK );
	b.mark( "crown", left + 12, RANK_TOP + 10, color );
	b.text( MODE_NAMES[mode] + " leaders", [ left + 38, RANK_TOP + 6, 105, LINE ], color );
	b.text( "Rating", [ left + 137, RANK_TOP + 6, 47, LINE ], GREY, 2 );
	const offset = page * QUEUE_RANK_ROWS;
	const loaded = board && board.page === Math.floor( offset / BOARD_ROWS );
	if ( !loaded || !board.total ) {
		b.text(
			loaded ? "No ranked players yet" : "Loading rankings...",
			[ left, RANK_TOP + 68, CARD_WIDTH, LINE ],
			GREY,
			1
		);
		return;
	}
	const start = offset % BOARD_ROWS;
	board.rows.slice( start, start + QUEUE_RANK_ROWS ).forEach( ( row, index ) => {
		const y = RANK_TOP + RANK_HEADER + index * RANK_LINE;
		const mine = board.own?.rank === row.rank;
		if ( mine || index % 2 === 0 ) b.fill( [ left + 5, y, CARD_WIDTH - 10, RANK_LINE ], mine ? HIGHLIGHT : STRIPE );
		b.text( String( row.rank ), [ left + 6, y, 28, RANK_LINE ], PODIUM_COLORS[row.rank - 1] ?? GREY, 1 );
		b.text( row.name, [ left + 38, y, 104, RANK_LINE ], mine ? JADE : WHITE );
		b.text( String( row.rating ), [ left + 143, y, 41, RANK_LINE ], color, 2 );
	} );
	const pages = Math.ceil( board.total / QUEUE_RANK_ROWS ), y = RANK_TOP + RANK_HEIGHT - 28;
	const prefix = PVP_RANK_PAGE_ID + mode + ":";
	b.text( (page + 1) + " / " + pages, [ left + 45, y, CARD_WIDTH - 90, 20 ], GREY, 1 );
	if ( page > 0 ) b.button( prefix + (page - 1), "<", [ left + 10, y, 32, 20 ] );
	if ( page + 1 < pages ) b.button( prefix + (page + 1), ">", [ left + CARD_WIDTH - 42, y, 32, 20 ] );
}

/*
================
queueGuide
================
*/
function queueGuide( b: ReturnType<typeof opsBuilder> ) {
	const left = BODY_INSET + MODES.length * (CARD_WIDTH + CARD_GAP);
	b.box( [ left, RANK_TOP, LIVE_WIDTH, RANK_HEIGHT ] );
	b.fill( [ left + 4, RANK_TOP + 4, LIVE_WIDTH - 8, RANK_HEADER - 6 ], INK );
	b.mark( "medal", left + 14, RANK_TOP + 8, JADE );
	b.text( "Round rules", [ left, RANK_TOP + 6, LIVE_WIDTH, LINE ], JADE, 1 );
	const rows = [
		[ "Win the match", "3 rounds" ],
		[ "Warmup", "30 s" ],
		[ "Round time", "90 s" ],
		[ "Timeout", "HP remaining %" ],
		[ "Arena radius", "50 m" ],
		[ "Forfeit outside", "5 s in combat" ]
	] as const;
	rows.forEach( ( [label, value], i ) => {
		const y = RANK_TOP + RANK_HEADER + i * RANK_LINE;
		b.text( label, [ left + 14, y, 104, RANK_LINE ], GREY );
		b.text( value, [ left + 120, y, 118, RANK_LINE ], i === rows.length - 1 ? GOLD : WHITE, 2 );
	} );
}

/*
================
twoVsTwoBlock

Why 2v2 cannot start from this player, or null when it can.
================
*/
function twoVsTwoBlock( party: PvpQueueViewInput["party"] ): string | null {
	if ( party.size !== 2 ) return "Needs a party of exactly two.";
	if ( !party.leader ) return "Only the party leader can queue.";
	return null;
}

/*
================
standingLines
================
*/
function standingLines( standing: PvpDuelStanding ): readonly (readonly [string, Color])[] {
	const place = standing.rank ? "Rank #" + standing.rank : "Unranked";
	return [
		[ "Rating " + (standing.rating || "-"), GOLD ],
		[
			standing.wins + " W  /  " + standing.losses + " L  (" + winRate( standing.wins, standing.losses ) + ")",
			WHITE
		],
		[ place, GREY ]
	];
}

/*
================
queuingLine

How many players queue for one mode, green while anyone does.
================
*/
function queuingLine( count: number ): readonly [string, Color] {
	if ( count <= 0 ) return [ "Nobody queuing", GREY ];
	return [ count + (count === 1 ? " player" : " players") + " queuing", GREEN ];
}

/*
================
pvpQueueView

The queue window: the two mode cards and the rules line.
================
*/
export function pvpQueueView( input: PvpQueueViewInput ): PvpDuelOp[] {
	const b = opsBuilder( input.origin[0], input.origin[1] );
	const { feed } = input;
	b.window( "PvP Queue", PVP_QUEUE_WIDTH, PVP_QUEUE_HEIGHT );
	if ( !feed ) {
		b.text(
			"Asking the shard...",
			[ BODY_INSET, PVP_QUEUE_HEIGHT / 2 - LINE / 2, PVP_QUEUE_WIDTH - 2 * BODY_INSET, LINE ],
			GREY,
			1
		);
		return b.ops;
	}
	MODES.forEach( ( mode, index ) => {
		const left = BODY_INSET + index * (CARD_WIDTH + CARD_GAP);
		const card: UiRect = [ left, BODY_TOP + 6, CARD_WIDTH, CARD_HEIGHT ];
		queueRankCard( b, left, mode, feed.boards?.[mode], input.rankPages?.[mode] ?? 0 );
		const queued = feed.queue?.mode === mode;
		b.box( card );
		const tint = queued ? JADE : mode === 1 ? GOLD : SKY;
		b.fill( [ left + 4, card[1] + 4, CARD_WIDTH - 8, 40 ], INK );
		b.fill( [ left + 4, card[1] + 3, CARD_WIDTH - 8, 2 ], tint );
		b.mark( mode === 1 ? "sword" : "shield", left + 16, card[1] + 15, tint );
		b.fill( [ left + 16, card[1] + 102, CARD_WIDTH - 32, 3 ], STRIPE );
		const record = feed.standings[mode - 1]!;
		const games = record.wins + record.losses;
		if ( games ) {
			b.fill( [ left + 16, card[1] + 102, Math.round( (CARD_WIDTH - 32) * record.wins / games ), 3 ], JADE );
		}
		if ( queued ) b.fill( [ left + 3, card[1] + 3, CARD_WIDTH - 6, CARD_HEIGHT - 6 ], HIGHLIGHT );
		b.text( MODE_NAMES[mode], [ left, card[1] + CARD_TITLE_Y, CARD_WIDTH, LINE ], tint, 1 );
		if ( feed.lobby ) {
			const [line, color] = queuingLine( feed.lobby.queued[mode - 1]! );
			b.text( line, [ left, card[1] + CARD_COUNT_Y, CARD_WIDTH, LINE ], color, 1 );
		}
		standingLines( feed.standings[mode - 1]! ).forEach( ( [value, color], line ) => {
			b.text( value, [ left, card[1] + CARD_STANDING_Y + line * LINE, CARD_WIDTH, LINE ], color, 1 );
		} );
		const blocked = mode === 2 ? twoVsTwoBlock( input.party ) : null;
		if ( blocked && !queued ) b.text( blocked, [ left, card[1] + CARD_BLOCK_Y, CARD_WIDTH, LINE ], RED, 1 );
		const buttonRect: UiRect = [
			left + (CARD_WIDTH - CARD_BUTTON_WIDTH) / 2,
			card[1] + CARD_HEIGHT - BUTTON_HEIGHT - 12,
			CARD_BUTTON_WIDTH,
			BUTTON_HEIGHT
		];
		if ( queued ) b.button( PVP_LEAVE_ID, "Leave queue", buttonRect, true );
		else if ( !feed.queue && !pvpDuelLiveMatch( feed, input.now ) && !blocked ) {
			b.button( PVP_JOIN_ID + mode, "Find match", buttonRect );
		}
	} );
	const status = pvpDuelLiveMatch( feed, input.now ) ?
		feed.watching ? "You are spectating a match." : "You are in a match." :
		feed.queue ?
		"Searching " + clock( input.now - feed.queue.sinceMs ) + "  -  estimated " + clock( feed.queue.estimateMs ) :
		"Stay within 50 m of center. You forfeit after 5 s outside during combat.";
	b.text( status, [ BODY_INSET, PVP_QUEUE_HEIGHT - 38, PVP_QUEUE_WIDTH - 2 * BODY_INSET, LINE ], GREY, 1 );
	liveColumn( b, feed );
	queueGuide( b );
	return b.ops;
}

/*
================
liveSide

One side of a running match as a row names it: the first fighter, and
how many stand with them.
================
*/
function liveSide( live: PvpDuelLive, first: boolean ): string {
	const side = live.fighters.filter( f => f.ours === first );
	if ( !side.length ) return "?";
	return side.length > 1 ? side[0]!.name + " +" + (side.length - 1) : side[0]!.name;
}

/*
================
liveColumn

The queue window's third column: one page of the running matches, a
row each (the sides, their round wins), and the pager. One click on a
row watches that match (hud/pvp-duel-hud.ts).
================
*/
function liveColumn( b: ReturnType<typeof opsBuilder>, feed: PvpDuelFeed ) {
	const left = BODY_INSET + MODES.length * (CARD_WIDTH + CARD_GAP);
	const top = BODY_TOP + 6;
	b.box( [ left, top, LIVE_WIDTH, CARD_HEIGHT ] );
	b.fill( [ left + 4, top + 3, LIVE_WIDTH - 8, 2 ], JADE );
	b.mark( "eye", left + 18, top + 10, JADE );
	b.text( "Live matches", [ left, top + CARD_TITLE_Y, LIVE_WIDTH, LINE ], GOLD, 1 );
	const page = feed.live;
	if ( !page?.matches.length ) {
		b.text( "No match is running.", [ left, top + CARD_HEIGHT / 2, LIVE_WIDTH, LINE ], GREY, 1 );
		return;
	}
	page.matches.slice( 0, LIVE_PAGE_ROWS ).forEach( ( live, index ) => {
		const label = liveSide( live, true ) + " vs " + liveSide( live, false ) + "   " + live.wins[0] + " - " +
			live.wins[1];
		const row: UiRect = [
			left + LIVE_ROW_INSET,
			top + LIVE_ROWS_Y + index * LIVE_ROW_PITCH,
			LIVE_WIDTH - 2 * LIVE_ROW_INSET,
			LIVE_ROW_HEIGHT
		];
		b.button( PVP_LIVE_ROW_ID + live.id, label, row );
	} );
	const pager: UiRect = [ left, top + LIVE_PAGER_Y, LIVE_WIDTH, LIVE_PAGER_HEIGHT ];
	b.text( "Click a match to watch  -  " + (page.page + 1) + " / " + Math.max( 1, page.pages ), pager, GREY, 1 );
	if ( page.page > 0 ) {
		b.button( PVP_LIVE_PREVIOUS_ID, "<", [ left + LIVE_ROW_INSET, pager[1], LIVE_PAGER_WIDTH, LIVE_PAGER_HEIGHT ] );
	}
	if ( page.page + 1 < page.pages ) {
		const x = left + LIVE_WIDTH - LIVE_ROW_INSET - LIVE_PAGER_WIDTH;
		b.button( PVP_LIVE_NEXT_ID, ">", [ x, pager[1], LIVE_PAGER_WIDTH, LIVE_PAGER_HEIGHT ] );
	}
}

// ============================================================================

/*
================
PvpKingsViewInput

What the board window draws: the mode on show and the page asked for;
a board for another mode or page reads as no answer yet.
================
*/
export interface PvpKingsViewInput {
	readonly origin: readonly [number, number];
	readonly board: PvpDuelBoard | null;
	readonly mode: PvpDuelMode;
	readonly page: number;
}

/*
================
rowCells
================
*/
function rowCells( row: PvpDuelBoardRow ): readonly string[] {
	return [
		"#" + row.rank,
		row.name,
		String( row.level ),
		String( row.rating ),
		row.wins + " / " + row.losses,
		winRate( row.wins, row.losses )
	];
}

/*
================
podium

The board's first three: the first in the middle, raised and crowned.
================
*/
function podium( b: ReturnType<typeof opsBuilder>, rows: readonly PvpDuelBoardRow[] ) {
	const order = [ 1, 0, 2 ];
	order.forEach( ( place, slot ) => {
		const row = rows[place];
		if ( !row ) return;
		const left = BODY_INSET + slot * (PODIUM_WIDTH + 12) + 12;
		const top = PODIUM_TOP + (place === 0 ? 0 : PODIUM_RISE);
		const color = PODIUM_COLORS[place]!;
		b.box( [ left, top, PODIUM_WIDTH, PODIUM_HEIGHT - (place === 0 ? 0 : PODIUM_RISE) ] );
		b.fill( [ left + 4, top + 4, PODIUM_WIDTH - 8, 19 ], INK );
		b.fill( [ left + 4, top + 2, PODIUM_WIDTH - 8, 2 ], color );
		b.mark( place === 0 ? "crown" : "medal", left + 10, top + 7, color );
		b.text( place === 0 ? "PvP King" : "#" + (place + 1), [ left, top + 6, PODIUM_WIDTH, LINE ], color, 1 );
		b.text( row.name, [ left, top + 6 + LINE, PODIUM_WIDTH, LINE ], WHITE, 1 );
		b.text( "Rating " + row.rating, [ left, top + 6 + 2 * LINE, PODIUM_WIDTH, LINE ], color, 1 );
	} );
}

/*
================
tableRow
================
*/
function tableRow( b: ReturnType<typeof opsBuilder>, values: readonly string[], top: number, color: Color ) {
	values.forEach( ( value, i ) => {
		const [left, width, hAlign] = COLUMNS[i]!;
		b.text( value, [ BODY_INSET + left, top, width, ROW_PITCH ], color, hAlign );
	} );
}

/*
================
pvpKingsView

The PvP Kings window.
================
*/
export function pvpKingsView( input: PvpKingsViewInput ): PvpDuelOp[] {
	const b = opsBuilder( input.origin[0], input.origin[1] );
	const board = input.board && input.board.mode === input.mode && input.board.page === input.page ?
		input.board :
		null;
	b.window( "PvP Kings", PVP_KINGS_WIDTH, PVP_KINGS_HEIGHT );
	MODES.forEach( ( mode, i ) => {
		b.button( PVP_BOARD_MODE_ID + mode, MODE_NAMES[mode], [
			BODY_INSET + i * (TAB_WIDTH + 6),
			BODY_TOP + 2,
			TAB_WIDTH,
			BUTTON_HEIGHT
		], mode === input.mode );
	} );
	const tableLeft = BODY_INSET, tableWidth = PVP_KINGS_WIDTH - 2 * BODY_INSET;
	if ( !board ) {
		b.text( "Waiting for the shard's answer.", [ tableLeft, TABLE_TOP + 60, tableWidth, LINE ], GREY, 1 );
		return b.ops;
	}
	if ( board.page === 0 ) podium( b, board.rows.slice( 0, PODIUM_PLACES ) );
	b.box( [ tableLeft - 4, TABLE_TOP - 4, tableWidth + 8, (PAGE_ROWS + 1) * ROW_PITCH + 12 ] );
	b.fill( [ tableLeft, TABLE_TOP, tableWidth, ROW_PITCH ], INK );
	tableRow( b, [ "Rank", "Name", "Level", "Rating", "W / L", "Win %" ], TABLE_TOP, GREY );
	board.rows.slice( 0, PAGE_ROWS ).forEach( ( row, i ) => {
		const top = TABLE_TOP + (i + 1) * ROW_PITCH;
		if ( i % 2 ) b.fill( [ tableLeft, top, tableWidth, ROW_PITCH ], STRIPE );
		if ( row.name === board.own?.name ) b.fill( [ tableLeft, top, tableWidth, ROW_PITCH ], HIGHLIGHT );
		tableRow( b, rowCells( row ), top, PODIUM_COLORS[row.rank - 1] ?? WHITE );
	} );
	if ( board.rows.length === 0 ) {
		b.text( "No ranked players yet.", [ tableLeft, TABLE_TOP + 3 * ROW_PITCH, tableWidth, LINE ], GREY, 1 );
	}
	const ownTop = TABLE_TOP + (PAGE_ROWS + 1) * ROW_PITCH + 14;
	b.fill( [ tableLeft, ownTop - 2, tableWidth, ROW_PITCH + 4 ], INK );
	if ( board.own ) tableRow( b, rowCells( board.own ), ownTop, GOLD );
	else b.text( "Play a ranked match to appear here.", [ tableLeft, ownTop, tableWidth, ROW_PITCH ], GREY, 1 );
	const pagerTop = PVP_KINGS_HEIGHT - 44;
	if ( board.page > 0 ) {
		b.button( PVP_BOARD_PREVIOUS_ID, "<", [ PVP_KINGS_WIDTH / 2 - 110, pagerTop, 40, BUTTON_HEIGHT ] );
	}
	b.text(
		"Page " + (board.page + 1) + " / " + Math.max( 1, board.pages ),
		[ PVP_KINGS_WIDTH / 2 - 60, pagerTop, 120, BUTTON_HEIGHT ],
		WHITE,
		1
	);
	if ( board.page + 1 < board.pages ) {
		b.button( PVP_BOARD_NEXT_ID, ">", [ PVP_KINGS_WIDTH / 2 + 70, pagerTop, 40, BUTTON_HEIGHT ] );
	}
	return b.ops;
}

// ============================================================================

/*
================
PvpDuelOverlayInput

What the top-center overlay draws this frame; resultUntil is when the
verdict card goes (hud/pvp-duel-hud.ts), 0 for none.
================
*/
export interface PvpDuelOverlayInput {
	readonly pose?: RegionXZ | null;
	readonly screenWidth: number;
	readonly feed: PvpDuelFeed;
	readonly now: number;
	readonly resultUntil: number;
}

/*
================
digitOps

A number in the arena's small digits, left edge at x.
================
*/
function digitOps( b: ReturnType<typeof opsBuilder>, value: number, x: number, y: number ): number {
	const digits = String( Math.max( 0, Math.trunc( value ) ) );
	[ ...digits ].forEach( ( digit, i ) => {
		b.image( nativeImage( SMALL_DIGIT + digit + ".ddj" ), [
			x + i * SCORE_DIGIT_SIZE[0],
			y,
			SCORE_DIGIT_SIZE[0],
			SCORE_DIGIT_SIZE[1]
		] );
	} );
	return digits.length * SCORE_DIGIT_SIZE[0];
}

/*
================
phaseLine

The match's phase as one line and its color.
================
*/
function phaseLine( match: PvpDuelMatch, now: number, pose?: RegionXZ | null ): readonly [string, Color] {
	const left = clock( match.phaseEndsAtMs - now );
	if ( match.held ) {
		return [ "Protected  |  Waiting for fighters  " + clock( now - match.phaseEndsAtMs ), GOLD ];
	}
	if ( match.phase === "countdown" && match.phaseEndsAtMs <= now ) {
		return [ "Protected - waiting for both fighters to arrive", GOLD ];
	}
	if ( match.phase === "countdown" ) return [ "Buff up " + left + "  -  Stay within 50 m of center", GOLD ];
	if ( match.phase === "fight" && pose && match.radius > 0 && sameCoordinateSpace( pose.regionId, match.region ) ) {
		const distance = planarDistance( pose, { regionId: match.region, x: match.x, z: match.z } );
		const metres = Math.floor( (match.radius - distance) / UNITS_PER_METRE );
		if ( metres < 0 ) return [ left + "  |  Outside! Return to center", RED ];
		if ( metres <= EDGE_WARNING_METRES ) return [ left + "  |  " + metres + " m to edge  -  Move inward", GOLD ];
		return [ "FIGHT!  " + left + " left  |  " + metres + " m to edge", WHITE ];
	}
	if ( match.phase === "fight" ) return [ "FIGHT!  " + left + " left  -  50 m arena radius", RED ];
	if ( match.phase === "reset" ) return [ "Next warmup in " + left, WHITE ];
	return [ "Match over - going home in " + left, WHITE ];
}

/*
================
scoreOps

Round, then our mark and wins, the colon, their wins and mark, centred
at cx on the pill's first line.
================
*/
function scoreOps( b: ReturnType<typeof opsBuilder>, match: PvpDuelMatch, cx: number, y: number ) {
	const width = 2 * MARK_SIZE + 2 * SCORE_DIGIT_SIZE[0] + 3 * 8 + SCORE_DIGIT_SIZE[0];
	let x = cx - width / 2;
	b.text(
		"Round " + (match.phase === "reset" ? match.round - 1 : match.round),
		[ x - 84, y, 76, SCORE_DIGIT_SIZE[1] ],
		WHITE,
		2
	);
	b.image( OUR_MARK, [ x, y + 2, MARK_SIZE, MARK_SIZE ] );
	x += MARK_SIZE + 8;
	x += digitOps( b, match.ours, x, y ) + 4;
	b.image( SMALL_COLON, [ x, y, SCORE_DIGIT_SIZE[0], SCORE_DIGIT_SIZE[1] ] );
	x += SCORE_DIGIT_SIZE[0] + 4;
	x += digitOps( b, match.theirs, x, y ) + 8;
	b.image( THEIR_MARK, [ x, y + 2, MARK_SIZE, MARK_SIZE ] );
	b.text( "First to 3", [ x + MARK_SIZE + 8, y, 76, SCORE_DIGIT_SIZE[1] ], GREY, 0 );
}

/*
================
verdictOps
================
*/
function verdictOps( b: ReturnType<typeof opsBuilder>, result: PvpDuelResult, cx: number, y: number, round?: number ) {
	if ( result.outcome === "void" && round === 1 ) {
		b.fill( [ cx - PILL_WIDTH / 2, y, PILL_WIDTH, PILL_HEIGHT ], SHADE );
		b.text( "Match cancelled", [ cx - PILL_WIDTH / 2, y + 5, PILL_WIDTH, LINE ], GOLD, 1 );
		b.text( "Ratings unchanged", [ cx - PILL_WIDTH / 2, y + 25, PILL_WIDTH, LINE ], WHITE, 1 );
		return;
	}
	const art = result.outcome === "win" ? VERDICT_WIN : result.outcome === "loss" ? VERDICT_LOSE : VERDICT_DRAW;
	b.image( art, [ cx - VERDICT_SIZE[0] / 2, y, VERDICT_SIZE[0], VERDICT_SIZE[1] ] );
	const delta = result.delta > 0 ? "+" + result.delta : String( result.delta );
	const line = result.outcome === "void" ?
		"Draw - ratings unchanged" :
		"Rating " + delta + "  (" + result.rating + ")";
	b.text(
		line,
		[ cx - PILL_WIDTH / 2, y + VERDICT_SIZE[1] + VERDICT_LINE_GAP, PILL_WIDTH, LINE ],
		result.delta >= 0 ? GREEN : RED,
		1
	);
}

function verdictBottom() {
	return PILL_TOP + VERDICT_INSET + VERDICT_SIZE[1] + VERDICT_LINE_GAP + LINE + OVERLAY_GAP;
}

// Damage is applied strike damage. Timeout compares the sum of each
// fighter's remaining HP percentage, including zero for fallen fighters.
function meterOps( b: ReturnType<typeof opsBuilder>, match: PvpDuelMatch, cx: number, y: number ) {
	const meter = match.meter;
	if ( !meter ) return;
	const left = cx - PILL_WIDTH / 2;
	b.fill( [ left, y, PILL_WIDTH, METER_HEIGHT ], SHADE );
	b.text( "Hit damage", [ cx - 50, y, 100, LINE ], GREY, 1 );
	b.text( "Timeout HP", [ cx - 50, y + LINE, 100, LINE ], GOLD, 1 );
	for ( const side of [ 0, 1 ] as const ) {
		const x = side ? cx + 48 : left + 6, color = side ? RED : DUEL_BLUE;
		b.text( meter.damage[side].toLocaleString( "en-US" ), [ x, y, 106, LINE ], color, 1 );
		b.text( meter.hp[side] + "%", [ x, y + LINE, 106, LINE ], color, 1 );
	}
}

/*
================
pvpDuelOverlayBottom

Where the top-center overlay ends this frame, its gap included, or 0
while it draws nothing. The target window shares the screen's top
center and stands below it (owner, 2026-12-12: "when you are in queue,
the monster window should be below it").
================
*/
export function pvpDuelOverlayBottom( feed: PvpDuelFeed | null, now: number, resultUntil: number ): number {
	if ( !feed ) return 0;
	if ( feed.result && resultUntil > now ) {
		return verdictBottom() + (feed.match?.meter ? METER_HEIGHT : 0);
	}
	const unwatch = feed.watching ? BUTTON_HEIGHT + OVERLAY_GAP : 0;
	if ( !pvpDuelLiveMatch( feed, now ) && !feed.queue && !unwatch ) return 0;
	return PILL_TOP + PILL_HEIGHT + OVERLAY_GAP + unwatch + (pvpDuelLiveMatch( feed, now )?.meter ? METER_HEIGHT : 0);
}

/*
================
unwatchOps

A spectator's Stop watching button, centred under the pill.
================
*/
function unwatchOps( b: ReturnType<typeof opsBuilder>, cx: number, y: number ) {
	b.button( PVP_UNWATCH_ID, "Stop watching", [ cx - UNWATCH_WIDTH / 2, y, UNWATCH_WIDTH, BUTTON_HEIGHT ] );
}

/*
================
pvpDuelOverlay

The top-center overlay, or nothing outside a queue, a match and the
verdict's window.
================
*/
export function pvpDuelOverlay( input: PvpDuelOverlayInput ): PvpDuelOp[] {
	const { feed, now } = input;
	const cx = input.screenWidth / 2;
	const b = opsBuilder( 0, 0 );
	const pill: UiRect = [ cx - PILL_WIDTH / 2, PILL_TOP, PILL_WIDTH, PILL_HEIGHT ];
	if ( feed.result && input.resultUntil > now ) {
		verdictOps( b, feed.result, cx, PILL_TOP + VERDICT_INSET, feed.match?.round );
		if ( feed.match?.meter ) meterOps( b, feed.match, cx, verdictBottom() );
		return b.ops;
	}
	const match = pvpDuelLiveMatch( feed, now );
	if ( feed.watching ) unwatchOps( b, cx, PILL_TOP + PILL_HEIGHT + OVERLAY_GAP + (match?.meter ? METER_HEIGHT : 0) );
	if ( match ) {
		b.fill( pill, SHADE );
		b.box( pill );
		scoreOps( b, match, cx, PILL_TOP + 3 );
		meterOps( b, match, cx, PILL_TOP + PILL_HEIGHT );
		const [line, color] = feed.leashForfeitAtMs !== null ?
			[ "Back to center! Forfeit in " + clock( feed.leashForfeitAtMs - now ), RED ] as const :
			phaseLine( match, now, feed.watching ? null : input.pose );
		b.text( line, [ pill[0], PILL_TOP + 28, PILL_WIDTH, LINE ], color, 1 );
		return b.ops;
	}
	if ( !feed.queue ) return b.ops;
	b.fill( pill, SHADE );
	b.box( pill );
	const textWidth = PILL_WIDTH - PILL_BUTTON_WIDTH - 24;
	b.text(
		"Finding " + MODE_NAMES[feed.queue.mode] + " match  " + clock( now - feed.queue.sinceMs ),
		[ pill[0] + 12, PILL_TOP + 6, textWidth, LINE ],
		GOLD,
		0
	);
	b.text(
		"Estimated wait " + clock( feed.queue.estimateMs ),
		[ pill[0] + 12, PILL_TOP + 26, textWidth, LINE ],
		GREY,
		0
	);
	b.button( PVP_PILL_LEAVE_ID, "Leave", [
		pill[0] + PILL_WIDTH - PILL_BUTTON_WIDTH - 10,
		PILL_TOP + 13,
		PILL_BUTTON_WIDTH,
		BUTTON_HEIGHT
	] );
	return b.ops;
}
