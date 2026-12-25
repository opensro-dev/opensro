/*
===========================================================================

pvp-duel-view.ts - the ranked duel's two windows as draw operations

Port-only, custom (server SRO_PVP_QUEUE; Experimental row "PvP queue").
Turns the duel feed (contracts/pvp-duel.ts) and the HUD's choices
(hud/pvp-duel-hud.ts) into the Battle Arena windows' op shapes
(hud/battle-arena-view.ts), whose painter ui.ts shares; ui.ts owns
nothing else of them. Two pictures, and the kit the top-center overlay
(hud/pvp-duel-overlay.ts) shares with them:

  - the queue window: two mode cards (1v1, 2v2) with the player's
    rating, record and place, and one Find Match / Leave Queue button
    each; 2v2 names why it cannot start unless the player leads a party
    of exactly two; a third column pages the running matches, and a
    click on one watches it (owner, 2026-12-12);
  - the PvP Kings window: mode tabs, a podium for the board's top three
    (the first crowned "PvP King"), the page's table and the player's
    own row pinned under it, and a pager.

Every picture is native art the arena family already ships: the msgbox2
frame over com_bg_tile_b, com_blacksquare_ boxes and com_mid_button02.

===========================================================================
*/
import { emblem, type Mark, JADE, SKY, INK, STRIPE } from "@/engine/foundation/ui/board-art";
import type { UiRect } from "@/engine/contracts/ui";
import type {
	PvpDuelBoard,
	PvpDuelBoardRow,
	PvpDuelFeed,
	PvpDuelLive,
	PvpDuelMatch,
	PvpDuelMode,
	PvpDuelStanding
} from "@/engine/contracts/pvp-duel";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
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
	PVP_LIVE_ROW_ID
} from "@/engine/foundation/gameplay/pvp-duel";

export type Color = readonly [number, number, number, number];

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

// The arena family's art (hud/battle-arena-view.ts); the overlay module
// reads the same ART prefix.
export const ART = "Media/interface/";
const MESSAGE_FRAME = ART + "messagebox/msgbox2_window_";
const BLACK_SQUARE = ART + "ifcommon/com_blacksquare_";
const TILE_B = nativeImage( ART + "ifcommon/bg_tile/com_bg_tile_b.ddj" );
const BUTTON = nativeImage( ART + "ifcommon/com_mid_button02.ddj" );

export const WHITE: Color = [ 1, 1, 1, 1 ];
export const GREY: Color = [ 0.7, 0.7, 0.7, 1 ];
export const GOLD: Color = [ 1, 222 / 255, 0, 1 ];
const SILVER: Color = [ 0.82, 0.86, 0.92, 1 ];
const BRONZE: Color = [ 0.86, 0.56, 0.3, 1 ];
export const GREEN: Color = [ 0.45, 1, 0.45, 1 ];
export const RED: Color = [ 1, 0.35, 0.3, 1 ];
const HIGHLIGHT: Color = [ 1, 222 / 255, 0, 0.14 ];
const PODIUM_COLORS = [ GOLD, SILVER, BRONZE ] as const;

// The windows' title line (the arena's msgbox2 title).
const TITLE_LEFT = 10, TITLE_TOP = 11, TITLE_HEIGHT = 12;
const BODY_INSET = 16, BODY_TOP = 36;
export const LINE = 18;
export const BUTTON_HEIGHT = 24;

// The queue window: two cards side by side, then the running matches.
export const PVP_QUEUE_WIDTH = 708;
export const PVP_QUEUE_HEIGHT = 434;
const RANK_TOP = 222, RANK_HEIGHT = 162, RANK_HEADER = 28, RANK_LINE = 20;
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

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const PERCENT = 100;

export const MODE_NAMES: Readonly<Record<PvpDuelMode, string>> = {
	1: "UIIT_PORT_PVP_DUEL_MODE_1",
	2: "UIIT_PORT_PVP_DUEL_MODE_2"
};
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
export function opsBuilder( ox: number, oy: number ) {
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
	page: number,
	copy: ( key: string ) => string
) {
	const color = mode === 1 ? GOLD : SKY;
	b.box( [ left, RANK_TOP, CARD_WIDTH, RANK_HEIGHT ] );
	b.fill( [ left + 4, RANK_TOP + 4, CARD_WIDTH - 8, RANK_HEADER - 6 ], INK );
	b.mark( "crown", left + 12, RANK_TOP + 10, color );
	b.text(
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_LEADERS" ), copy( MODE_NAMES[mode] ) ),
		[ left + 38, RANK_TOP + 6, 105, LINE ],
		color
	);
	b.text( copy( "UIIT_PORT_PVP_DUEL_RATING" ), [ left + 137, RANK_TOP + 6, 47, LINE ], GREY, 2 );
	const offset = page * QUEUE_RANK_ROWS;
	const loaded = board && board.page === Math.floor( offset / BOARD_ROWS );
	if ( !loaded || !board.total ) {
		b.text(
			copy( loaded ? "UIIT_PORT_PVP_DUEL_NO_RANKED_CARD" : "UIIT_PORT_PVP_DUEL_LOADING" ),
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
function queueGuide( b: ReturnType<typeof opsBuilder>, copy: ( key: string ) => string ) {
	const left = BODY_INSET + MODES.length * (CARD_WIDTH + CARD_GAP);
	b.box( [ left, RANK_TOP, LIVE_WIDTH, RANK_HEIGHT ] );
	b.fill( [ left + 4, RANK_TOP + 4, LIVE_WIDTH - 8, RANK_HEADER - 6 ], INK );
	b.mark( "medal", left + 14, RANK_TOP + 8, JADE );
	b.text( copy( "UIIT_PORT_PVP_DUEL_RULES" ), [ left, RANK_TOP + 6, LIVE_WIDTH, LINE ], JADE, 1 );
	const rows = [
		[ "UIIT_PORT_PVP_DUEL_RULE_WIN", "UIIT_PORT_PVP_DUEL_RULE_WIN_VALUE" ],
		[ "UIIT_PORT_PVP_DUEL_RULE_WARMUP", "UIIT_PORT_PVP_DUEL_RULE_WARMUP_VALUE" ],
		[ "UIIT_PORT_PVP_DUEL_RULE_TIME", "UIIT_PORT_PVP_DUEL_RULE_TIME_VALUE" ],
		[ "UIIT_PORT_PVP_DUEL_RULE_TIMEOUT", "UIIT_PORT_PVP_DUEL_RULE_TIMEOUT_VALUE" ],
		[ "UIIT_PORT_PVP_DUEL_RULE_RADIUS", "UIIT_PORT_PVP_DUEL_RULE_RADIUS_VALUE" ],
		[ "UIIT_PORT_PVP_DUEL_RULE_FORFEIT", "UIIT_PORT_PVP_DUEL_RULE_FORFEIT_VALUE" ]
	] as const;
	rows.forEach( ( [label, value], i ) => {
		const y = RANK_TOP + RANK_HEADER + i * RANK_LINE;
		b.text( copy( label ), [ left + 14, y, 104, RANK_LINE ], GREY );
		b.text( copy( value ), [ left + 120, y, 118, RANK_LINE ], i === rows.length - 1 ? GOLD : WHITE, 2 );
	} );
}

/*
================
twoVsTwoBlock

Why 2v2 cannot start from this player, or null when it can.
================
*/
function twoVsTwoBlock(
	party: PvpQueueViewInput["party"],
	copy: ( key: string ) => string
): string | null {
	if ( party.size !== 2 ) return copy( "UIIT_PORT_PVP_DUEL_NEEDS_TWO" );
	if ( !party.leader ) return copy( "UIIT_PORT_PVP_DUEL_LEADER_ONLY" );
	return null;
}

/*
================
standingLines
================
*/
function standingLines(
	standing: PvpDuelStanding,
	copy: ( key: string ) => string
): readonly (readonly [string, Color])[] {
	const place = standing.rank ?
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RANK" ), standing.rank ) :
		copy( "UIIT_PORT_PVP_DUEL_UNRANKED" );
	return [
		[ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RATING_VALUE" ), standing.rating || "-" ), GOLD ],
		[
			tooltipFormat(
				copy( "UIIT_PORT_PVP_DUEL_RECORD" ),
				standing.wins,
				standing.losses,
				winRate( standing.wins, standing.losses )
			),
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
function queuingLine(
	count: number,
	copy: ( key: string ) => string
): readonly [string, Color] {
	if ( count <= 0 ) return [ copy( "UIIT_PORT_PVP_DUEL_NOBODY_QUEUING" ), GREY ];
	return [
		tooltipFormat(
			copy( count === 1 ? "UIIT_PORT_PVP_DUEL_QUEUING_ONE" : "UIIT_PORT_PVP_DUEL_QUEUING_MANY" ),
			count
		),
		GREEN
	];
}

/*
================
pvpQueueView

The queue window: the two mode cards and the rules line.
================
*/
export function pvpQueueView(
	input: PvpQueueViewInput,
	copy: ( key: string ) => string
): PvpDuelOp[] {
	const b = opsBuilder( input.origin[0], input.origin[1] );
	const { feed } = input;
	b.window( copy( "UIIT_PORT_PVP_DUEL_QUEUE_TITLE" ), PVP_QUEUE_WIDTH, PVP_QUEUE_HEIGHT );
	if ( !feed ) {
		b.text(
			copy( "UIIT_PORT_PVP_DUEL_ASKING" ),
			[ BODY_INSET, PVP_QUEUE_HEIGHT / 2 - LINE / 2, PVP_QUEUE_WIDTH - 2 * BODY_INSET, LINE ],
			GREY,
			1
		);
		return b.ops;
	}
	MODES.forEach( ( mode, index ) => {
		const left = BODY_INSET + index * (CARD_WIDTH + CARD_GAP);
		const card: UiRect = [ left, BODY_TOP + 6, CARD_WIDTH, CARD_HEIGHT ];
		queueRankCard( b, left, mode, feed.boards?.[mode], input.rankPages?.[mode] ?? 0, copy );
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
		b.text( copy( MODE_NAMES[mode] ), [ left, card[1] + CARD_TITLE_Y, CARD_WIDTH, LINE ], tint, 1 );
		if ( feed.lobby ) {
			const [line, color] = queuingLine( feed.lobby.queued[mode - 1]!, copy );
			b.text( line, [ left, card[1] + CARD_COUNT_Y, CARD_WIDTH, LINE ], color, 1 );
		}
		standingLines( feed.standings[mode - 1]!, copy ).forEach( ( [value, color], line ) => {
			b.text( value, [ left, card[1] + CARD_STANDING_Y + line * LINE, CARD_WIDTH, LINE ], color, 1 );
		} );
		const blocked = mode === 2 ? twoVsTwoBlock( input.party, copy ) : null;
		if ( blocked && !queued ) b.text( blocked, [ left, card[1] + CARD_BLOCK_Y, CARD_WIDTH, LINE ], RED, 1 );
		const buttonRect: UiRect = [
			left + (CARD_WIDTH - CARD_BUTTON_WIDTH) / 2,
			card[1] + CARD_HEIGHT - BUTTON_HEIGHT - 12,
			CARD_BUTTON_WIDTH,
			BUTTON_HEIGHT
		];
		if ( queued ) b.button( PVP_LEAVE_ID, copy( "UIIT_PORT_PVP_DUEL_LEAVE_QUEUE" ), buttonRect, true );
		else if ( !feed.queue && !pvpDuelLiveMatch( feed, input.now ) && !blocked ) {
			b.button( PVP_JOIN_ID + mode, copy( "UIIT_PORT_PVP_DUEL_FIND_MATCH" ), buttonRect );
		}
	} );
	const status = pvpDuelLiveMatch( feed, input.now ) ?
		copy( feed.watching ? "UIIT_PORT_PVP_DUEL_SPECTATING" : "UIIT_PORT_PVP_DUEL_IN_MATCH" ) :
		feed.queue ?
		tooltipFormat(
			copy( "UIIT_PORT_PVP_DUEL_SEARCHING" ),
			clock( input.now - feed.queue.sinceMs ),
			clock( feed.queue.estimateMs )
		) :
		copy( "UIIT_PORT_PVP_DUEL_STAY_CENTER" );
	b.text( status, [ BODY_INSET, PVP_QUEUE_HEIGHT - 38, PVP_QUEUE_WIDTH - 2 * BODY_INSET, LINE ], GREY, 1 );
	liveColumn( b, feed, copy );
	queueGuide( b, copy );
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
function liveColumn(
	b: ReturnType<typeof opsBuilder>,
	feed: PvpDuelFeed,
	copy: ( key: string ) => string
) {
	const left = BODY_INSET + MODES.length * (CARD_WIDTH + CARD_GAP);
	const top = BODY_TOP + 6;
	b.box( [ left, top, LIVE_WIDTH, CARD_HEIGHT ] );
	b.fill( [ left + 4, top + 3, LIVE_WIDTH - 8, 2 ], JADE );
	b.mark( "eye", left + 18, top + 10, JADE );
	b.text( copy( "UIIT_PORT_PVP_DUEL_LIVE" ), [ left, top + CARD_TITLE_Y, LIVE_WIDTH, LINE ], GOLD, 1 );
	const page = feed.live;
	if ( !page?.matches.length ) {
		b.text( copy( "UIIT_PORT_PVP_DUEL_NO_LIVE" ), [ left, top + CARD_HEIGHT / 2, LIVE_WIDTH, LINE ], GREY, 1 );
		return;
	}
	page.matches.slice( 0, LIVE_PAGE_ROWS ).forEach( ( live, index ) => {
		const label = tooltipFormat(
			copy( "UIIT_PORT_PVP_DUEL_LIVE_ROW" ),
			liveSide( live, true ),
			liveSide( live, false ),
			live.wins[0],
			live.wins[1]
		);
		const row: UiRect = [
			left + LIVE_ROW_INSET,
			top + LIVE_ROWS_Y + index * LIVE_ROW_PITCH,
			LIVE_WIDTH - 2 * LIVE_ROW_INSET,
			LIVE_ROW_HEIGHT
		];
		b.button( PVP_LIVE_ROW_ID + live.id, label, row );
	} );
	const pager: UiRect = [ left, top + LIVE_PAGER_Y, LIVE_WIDTH, LIVE_PAGER_HEIGHT ];
	b.text(
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_LIVE_PAGE" ), page.page + 1, Math.max( 1, page.pages ) ),
		pager,
		GREY,
		1
	);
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
function rowCells( row: PvpDuelBoardRow, copy: ( key: string ) => string ): readonly string[] {
	return [
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RANK_HASH" ), row.rank ),
		row.name,
		String( row.level ),
		String( row.rating ),
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RECORD_SHORT" ), row.wins, row.losses ),
		winRate( row.wins, row.losses )
	];
}

/*
================
podium

The board's first three: the first in the middle, raised and crowned.
================
*/
function podium(
	b: ReturnType<typeof opsBuilder>,
	rows: readonly PvpDuelBoardRow[],
	copy: ( key: string ) => string
) {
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
		b.text(
			place === 0 ?
				copy( "UIIT_PORT_PVP_DUEL_PODIUM_KING" ) :
				tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RANK_HASH" ), place + 1 ),
			[ left, top + 6, PODIUM_WIDTH, LINE ],
			color,
			1
		);
		b.text( row.name, [ left, top + 6 + LINE, PODIUM_WIDTH, LINE ], WHITE, 1 );
		b.text(
			tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RATING_VALUE" ), row.rating ),
			[ left, top + 6 + 2 * LINE, PODIUM_WIDTH, LINE ],
			color,
			1
		);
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
export function pvpKingsView(
	input: PvpKingsViewInput,
	copy: ( key: string ) => string
): PvpDuelOp[] {
	const b = opsBuilder( input.origin[0], input.origin[1] );
	const board = input.board && input.board.mode === input.mode && input.board.page === input.page ?
		input.board :
		null;
	b.window( copy( "UIIT_PORT_PVP_DUEL_KINGS_TITLE" ), PVP_KINGS_WIDTH, PVP_KINGS_HEIGHT );
	MODES.forEach( ( mode, i ) => {
		b.button( PVP_BOARD_MODE_ID + mode, copy( MODE_NAMES[mode] ), [
			BODY_INSET + i * (TAB_WIDTH + 6),
			BODY_TOP + 2,
			TAB_WIDTH,
			BUTTON_HEIGHT
		], mode === input.mode );
	} );
	const tableLeft = BODY_INSET, tableWidth = PVP_KINGS_WIDTH - 2 * BODY_INSET;
	if ( !board ) {
		b.text( copy( "UIIT_PORT_PVP_DUEL_WAITING_BOARD" ), [ tableLeft, TABLE_TOP + 60, tableWidth, LINE ], GREY, 1 );
		return b.ops;
	}
	if ( board.page === 0 ) podium( b, board.rows.slice( 0, PODIUM_PLACES ), copy );
	b.box( [ tableLeft - 4, TABLE_TOP - 4, tableWidth + 8, (PAGE_ROWS + 1) * ROW_PITCH + 12 ] );
	b.fill( [ tableLeft, TABLE_TOP, tableWidth, ROW_PITCH ], INK );
	tableRow(
		b,
		[
			copy( "UIIT_CTL_TC_HONOR_RANK" ),
			copy( "UIIT_STT_TITLE" ),
			copy( "UIIT_STT_LEVEL" ),
			copy( "UIIT_PORT_PVP_DUEL_COL_RATING" ),
			copy( "UIIT_PORT_PVP_DUEL_COL_RECORD" ),
			copy( "UIIT_PORT_PVP_DUEL_COL_WIN_RATE" )
		],
		TABLE_TOP,
		GREY
	);
	board.rows.slice( 0, PAGE_ROWS ).forEach( ( row, i ) => {
		const top = TABLE_TOP + (i + 1) * ROW_PITCH;
		if ( i % 2 ) b.fill( [ tableLeft, top, tableWidth, ROW_PITCH ], STRIPE );
		if ( row.name === board.own?.name ) b.fill( [ tableLeft, top, tableWidth, ROW_PITCH ], HIGHLIGHT );
		tableRow( b, rowCells( row, copy ), top, PODIUM_COLORS[row.rank - 1] ?? WHITE );
	} );
	if ( board.rows.length === 0 ) {
		b.text(
			copy( "UIIT_PORT_PVP_DUEL_NO_RANKED_BOARD" ),
			[ tableLeft, TABLE_TOP + 3 * ROW_PITCH, tableWidth, LINE ],
			GREY,
			1
		);
	}
	const ownTop = TABLE_TOP + (PAGE_ROWS + 1) * ROW_PITCH + 14;
	b.fill( [ tableLeft, ownTop - 2, tableWidth, ROW_PITCH + 4 ], INK );
	if ( board.own ) tableRow( b, rowCells( board.own, copy ), ownTop, GOLD );
	else b.text( copy( "UIIT_PORT_PVP_DUEL_PLAY_RANKED" ), [ tableLeft, ownTop, tableWidth, ROW_PITCH ], GREY, 1 );
	const pagerTop = PVP_KINGS_HEIGHT - 44;
	if ( board.page > 0 ) {
		b.button( PVP_BOARD_PREVIOUS_ID, "<", [ PVP_KINGS_WIDTH / 2 - 110, pagerTop, 40, BUTTON_HEIGHT ] );
	}
	b.text(
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_PAGE" ), board.page + 1, Math.max( 1, board.pages ) ),
		[ PVP_KINGS_WIDTH / 2 - 60, pagerTop, 120, BUTTON_HEIGHT ],
		WHITE,
		1
	);
	if ( board.page + 1 < board.pages ) {
		b.button( PVP_BOARD_NEXT_ID, ">", [ PVP_KINGS_WIDTH / 2 + 70, pagerTop, 40, BUTTON_HEIGHT ] );
	}
	return b.ops;
}
