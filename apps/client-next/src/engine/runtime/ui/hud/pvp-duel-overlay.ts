/*
===========================================================================

pvp-duel-overlay.ts - the ranked duel's top-center overlay

Port-only, custom (server SRO_PVP_QUEUE; Experimental row "PvP queue").
The third picture of the duel family (hud/pvp-duel-view.ts draws the
queue and PvP Kings windows): the queue pill (time waited, the estimate,
Leave), and in a match the round and score, the phase line (the
protected countdown, the fight, the reset), the leash warning and the
verdict card; under it a fighter's Ready and Surrender buttons or a
spectator's Stop watching. Its art is
the arena family's small digits and team marks and its verdict pictures.

===========================================================================
*/
import type { WindowOp } from "@/engine/foundation/ui/window-ops";
import { planarDistance, sameCoordinateSpace, type RegionXZ } from "@/engine/foundation/world/world-space";
import type { UiRect } from "@/engine/contracts/ui";
import type { PvpDuelFeed, PvpDuelMatch, PvpDuelResult } from "@/engine/contracts/pvp-duel";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import { PVP_DUEL_OUR_MARK, PVP_DUEL_THEIR_MARK } from "@/engine/foundation/ui/overhead-layout";
import {
	PVP_PILL_LEAVE_ID,
	PVP_READY_ID,
	PVP_SURRENDER_ID,
	PVP_UNWATCH_ID,
	pvpDuelLiveMatch,
	pvpDuelReadyOpen,
	pvpDuelSurrenderOpen
} from "@/engine/foundation/gameplay/pvp-duel";
import {
	ART,
	BUTTON_HEIGHT,
	clock,
	GOLD,
	GREEN,
	GREY,
	LINE,
	MODE_NAMES,
	opsBuilder,
	RED,
	WHITE,
	type Color
} from "./pvp-duel-view";

// The arena family's art the overlay adds to the view's.
const SMALL_DIGIT = ART + "guild/gil_small_count_";
const SMALL_COLON = nativeImage( ART + "guild/gil_small_count.ddj" );
const OUR_MARK = nativeImage( PVP_DUEL_OUR_MARK );
const THEIR_MARK = nativeImage( PVP_DUEL_THEIR_MARK );
const VERDICT_WIN = nativeImage( ART + "guild/gil_win.ddj" );
const VERDICT_LOSE = nativeImage( ART + "guild/gil_lose.ddj" );
const VERDICT_DRAW = nativeImage( ART + "guild/gil_draw.ddj" );

const SHADE: Color = [ 0, 0, 0, 0.55 ];
const UNITS_PER_METRE = 10, EDGE_WARNING_METRES = 15;

// The overlay: a pill at the screen's top center.
const METER_HEIGHT = 38;
const DUEL_BLUE: Color = [ 0.48, 0.82, 1, 1 ];
const PILL_TOP = 6;
const PILL_WIDTH = 320, PILL_HEIGHT = 50;
const PILL_BUTTON_WIDTH = 64;
// A spectator's Stop watching and a fighter's Ready and Surrender, under
// the pill.
const UNWATCH_WIDTH = 120, READY_WIDTH = 120, SURRENDER_WIDTH = 160, BUTTON_GAP = 8;
const SCORE_DIGIT_SIZE = [ 12, 24 ] as const;
const MARK_SIZE = 19;
const VERDICT_SIZE = [ 181, 40 ] as const;
// The verdict card's art from the pill's top, and its rating line under it.
const VERDICT_INSET = 4, VERDICT_LINE_GAP = 2;
// The gap between the overlay and the target window it pushes down.
const OVERLAY_GAP = 4;

/*
================
PvpDuelOverlayInput

What the top-center overlay draws this frame; resultUntil is when the
verdict card goes (hud/pvp-duel-hud.ts), 0 for none; surrenderUntil is
until when a second press of Surrender sends it.
================
*/
export interface PvpDuelOverlayInput {
	readonly pose?: RegionXZ | null;
	readonly screenWidth: number;
	readonly feed: PvpDuelFeed;
	readonly now: number;
	readonly resultUntil: number;
	readonly surrenderUntil?: number;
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
function phaseLine(
	match: PvpDuelMatch,
	now: number,
	pose: RegionXZ | null | undefined,
	copy: ( key: string ) => string
): readonly [string, Color] {
	const left = clock( match.phaseEndsAtMs - now );
	if ( match.held ) {
		return [
			tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_HELD" ), clock( now - match.phaseEndsAtMs ) ),
			GOLD
		];
	}
	if ( match.phase === "countdown" && match.phaseEndsAtMs <= now ) {
		return [ copy( "UIIT_PORT_PVP_DUEL_WAITING_FIGHTERS" ), GOLD ];
	}
	if ( match.phase === "countdown" ) {
		return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_BUFF_UP" ), left ), GOLD ];
	}
	if ( match.phase === "fight" && pose && match.radius > 0 && sameCoordinateSpace( pose.regionId, match.region ) ) {
		const distance = planarDistance( pose, { regionId: match.region, x: match.x, z: match.z } );
		const metres = Math.floor( (match.radius - distance) / UNITS_PER_METRE );
		if ( metres < 0 ) return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_OUTSIDE" ), left ), RED ];
		if ( metres <= EDGE_WARNING_METRES ) {
			return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_EDGE_WARNING" ), left, metres ), GOLD ];
		}
		return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_FIGHT_EDGE" ), left, metres ), WHITE ];
	}
	if ( match.phase === "fight" ) return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_FIGHT" ), left ), RED ];
	if ( match.phase === "reset" ) return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_NEXT_WARMUP" ), left ), WHITE ];
	return [ tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_OVER" ), left ), WHITE ];
}

/*
================
scoreOps

Round, then our mark and wins, the colon, their wins and mark, centred
at cx on the pill's first line.
================
*/
function scoreOps(
	b: ReturnType<typeof opsBuilder>,
	match: PvpDuelMatch,
	cx: number,
	y: number,
	copy: ( key: string ) => string
) {
	const width = 2 * MARK_SIZE + 2 * SCORE_DIGIT_SIZE[0] + 3 * 8 + SCORE_DIGIT_SIZE[0];
	let x = cx - width / 2;
	b.text(
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_ROUND" ), match.phase === "reset" ? match.round - 1 : match.round ),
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
	b.text( copy( "UIIT_PORT_PVP_DUEL_FIRST_TO" ), [ x + MARK_SIZE + 8, y, 76, SCORE_DIGIT_SIZE[1] ], GREY, 0 );
}

/*
================
verdictOps
================
*/
function verdictOps(
	b: ReturnType<typeof opsBuilder>,
	result: PvpDuelResult,
	cx: number,
	y: number,
	round: number | undefined,
	copy: ( key: string ) => string
) {
	if ( result.outcome === "void" && round === 1 ) {
		b.fill( [ cx - PILL_WIDTH / 2, y, PILL_WIDTH, PILL_HEIGHT ], SHADE );
		b.text( copy( "UIIT_PORT_PVP_DUEL_CANCELLED" ), [ cx - PILL_WIDTH / 2, y + 5, PILL_WIDTH, LINE ], GOLD, 1 );
		b.text(
			copy( "UIIT_PORT_PVP_DUEL_RATINGS_UNCHANGED" ),
			[ cx - PILL_WIDTH / 2, y + 25, PILL_WIDTH, LINE ],
			WHITE,
			1
		);
		return;
	}
	const art = result.outcome === "win" ? VERDICT_WIN : result.outcome === "loss" ? VERDICT_LOSE : VERDICT_DRAW;
	b.image( art, [ cx - VERDICT_SIZE[0] / 2, y, VERDICT_SIZE[0], VERDICT_SIZE[1] ] );
	const delta = result.delta > 0 ? "+" + result.delta : String( result.delta );
	const line = result.outcome === "void" ?
		copy( "UIIT_PORT_PVP_DUEL_DRAW" ) :
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_RATING_DELTA" ), delta, result.rating );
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
function meterOps(
	b: ReturnType<typeof opsBuilder>,
	match: PvpDuelMatch,
	cx: number,
	y: number,
	copy: ( key: string ) => string
) {
	const meter = match.meter;
	if ( !meter ) return;
	const left = cx - PILL_WIDTH / 2;
	b.fill( [ left, y, PILL_WIDTH, METER_HEIGHT ], SHADE );
	b.text( copy( "UIIT_PORT_PVP_DUEL_HIT_DAMAGE" ), [ cx - 50, y, 100, LINE ], GREY, 1 );
	b.text( copy( "UIIT_PORT_PVP_DUEL_TIMEOUT_HP" ), [ cx - 50, y + LINE, 100, LINE ], GOLD, 1 );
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
	const open = feed.watching || pvpDuelSurrenderOpen( feed, now ) || pvpDuelReadyOpen( feed, now );
	const button = open ? BUTTON_HEIGHT + OVERLAY_GAP : 0;
	if ( !pvpDuelLiveMatch( feed, now ) && !feed.queue && !button ) return 0;
	return PILL_TOP + PILL_HEIGHT + OVERLAY_GAP + button + (pvpDuelLiveMatch( feed, now )?.meter ? METER_HEIGHT : 0);
}

/*
================
unwatchOps

A spectator's Stop watching button, centred under the pill.
================
*/
function unwatchOps(
	b: ReturnType<typeof opsBuilder>,
	cx: number,
	y: number,
	copy: ( key: string ) => string
) {
	b.button(
		PVP_UNWATCH_ID,
		copy( "UIIT_PORT_PVP_DUEL_STOP_WATCHING" ),
		[ cx - UNWATCH_WIDTH / 2, y, UNWATCH_WIDTH, BUTTON_HEIGHT ]
	);
}

/*
================
fighterButtons

A fighter's buttons in one row, centred under the pill: Ready in a
warmup, lit once pressed and counting everyone's, and Surrender, lit and
asking for the second press after the first.
================
*/
function fighterButtons(
	b: ReturnType<typeof opsBuilder>,
	input: PvpDuelOverlayInput,
	cx: number,
	y: number,
	copy: ( key: string ) => string
) {
	const { feed, now } = input;
	const ready = pvpDuelReadyOpen( feed, now ), surrender = pvpDuelSurrenderOpen( feed, now );
	const width = (ready ? READY_WIDTH : 0) + (surrender ? SURRENDER_WIDTH : 0) + (ready && surrender ? BUTTON_GAP : 0);
	const left = cx - width / 2;
	if ( ready ) {
		const count = feed.ready;
		const label = count ?
			tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_READY_COUNT" ), count.ready, count.fighters ) :
			copy( "UIIT_PORT_PVP_DUEL_READY" );
		b.button( PVP_READY_ID, label, [ left, y, READY_WIDTH, BUTTON_HEIGHT ], count?.mine === true );
	}
	if ( !surrender ) return;
	const armed = (input.surrenderUntil ?? 0) > now;
	b.button(
		PVP_SURRENDER_ID,
		copy( armed ? "UIIT_PORT_PVP_DUEL_SURRENDER_CONFIRM" : "UIIT_PORT_PVP_DUEL_SURRENDER" ),
		[ left + width - SURRENDER_WIDTH, y, SURRENDER_WIDTH, BUTTON_HEIGHT ],
		armed
	);
}

/*
================
pvpDuelOverlay

The top-center overlay, or nothing outside a queue, a match and the
verdict's window.
================
*/
export function pvpDuelOverlay(
	input: PvpDuelOverlayInput,
	copy: ( key: string ) => string
): WindowOp[] {
	const { feed, now } = input;
	const cx = input.screenWidth / 2;
	const b = opsBuilder( 0, 0 );
	const pill: UiRect = [ cx - PILL_WIDTH / 2, PILL_TOP, PILL_WIDTH, PILL_HEIGHT ];
	if ( feed.result && input.resultUntil > now ) {
		verdictOps( b, feed.result, cx, PILL_TOP + VERDICT_INSET, feed.match?.round, copy );
		if ( feed.match?.meter ) meterOps( b, feed.match, cx, verdictBottom(), copy );
		return b.ops;
	}
	const match = pvpDuelLiveMatch( feed, now );
	const buttonTop = PILL_TOP + PILL_HEIGHT + OVERLAY_GAP + (match?.meter ? METER_HEIGHT : 0);
	if ( feed.watching ) unwatchOps( b, cx, buttonTop, copy );
	fighterButtons( b, input, cx, buttonTop, copy );
	if ( match ) {
		b.fill( pill, SHADE );
		b.box( pill );
		scoreOps( b, match, cx, PILL_TOP + 3, copy );
		meterOps( b, match, cx, PILL_TOP + PILL_HEIGHT, copy );
		const [line, color] = feed.leashForfeitAtMs !== null ?
			[
				tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_BACK_TO_CENTER" ), clock( feed.leashForfeitAtMs - now ) ),
				RED
			] as const :
			phaseLine( match, now, feed.watching ? null : input.pose, copy );
		b.text( line, [ pill[0], PILL_TOP + 28, PILL_WIDTH, LINE ], color, 1 );
		return b.ops;
	}
	if ( !feed.queue ) return b.ops;
	b.fill( pill, SHADE );
	b.box( pill );
	const textWidth = PILL_WIDTH - PILL_BUTTON_WIDTH - 24;
	b.text(
		tooltipFormat(
			copy( "UIIT_PORT_PVP_DUEL_FINDING" ),
			copy( MODE_NAMES[feed.queue.mode] ),
			clock( now - feed.queue.sinceMs )
		),
		[ pill[0] + 12, PILL_TOP + 6, textWidth, LINE ],
		GOLD,
		0
	);
	b.text(
		tooltipFormat( copy( "UIIT_PORT_PVP_DUEL_ESTIMATED_WAIT" ), clock( feed.queue.estimateMs ) ),
		[ pill[0] + 12, PILL_TOP + 26, textWidth, LINE ],
		GREY,
		0
	);
	b.button( PVP_PILL_LEAVE_ID, copy( "UIIT_CTL_LEAVE_PARTY" ), [
		pill[0] + PILL_WIDTH - PILL_BUTTON_WIDTH - 10,
		PILL_TOP + 13,
		PILL_BUTTON_WIDTH,
		BUTTON_HEIGHT
	] );
	return b.ops;
}
