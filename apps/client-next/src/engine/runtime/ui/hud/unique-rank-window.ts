/*
===========================================================================

unique-rank-window.ts - draws the unique damage ranking window

Port-only, not native. unique-rank-hud.ts owns which ranking is open; this
module draws it: place, name, damage, share and party place, the viewer's
row tinted, and the viewer's own row under a rule when it placed below the
list.

===========================================================================
*/
import { portWindowTile } from "@/engine/foundation/ui/window-box";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { UniqueDamageRank } from "@/engine/contracts/unique-rank";
import { type UniqueRankLine, uniqueRankLines } from "@/engine/foundation/gameplay/unique-rank";
import type { UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";

type Color = UiQuad["color"];

/*
================
UniqueRankPaint

The frame primitives ui.ts lends this window. It is captured under its own
owner name.
================
*/
type UniqueRankPaint = Omit<WindowButtonPaint, "endWindow"> & {
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: Color; } ): void;
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number], owner: string ): void;
};

const WIDTH = 424;
const ROW_PITCH = 20;
const HEADER_TOP = 40;
const LIST_TOP = 64;
const LIST_RULE_RISE = 3;
// The gap above the viewer's own row, its rule in the middle.
const OWN_GAP = 10;
// The room under the list for the Confirm button, and the button's rise.
const FOOT = 56;
const BUTTON_RISE = 40;
const BUTTON_WIDTH = 120;
const ROW_INSET = 10;
const RULE_HEIGHT = 1;
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
const HEADER = [ "Rank", "Name", "Damage", "%", "Party" ] as const;
// [left, width, hAlign] of the rank, name, damage, share and party columns.
const COLUMNS = [
	[ 14, 36, 1 ],
	[ 56, 160, 0 ],
	[ 220, 90, 2 ],
	[ 316, 52, 2 ],
	[ 374, 36, 1 ]
] as const;
const HEADER_COLOR = [ 180 / 255, 180 / 255, 180 / 255, 1 ] as const;
const GOLD = [ .94, .85, .63, 1 ] as const;
const SELF_TINT = [ .94, .85, .63, .16 ] as const;

/*
================
lineCells
================
*/
function lineCells( line: UniqueRankLine ): readonly string[] {
	return [ line.rank, line.name, line.damage, line.share, line.party ];
}

/*
================
drawUniqueRank
================
*/
export function drawUniqueRank(
	frame: UiAuthoredFrame,
	draw: UniqueRankPaint,
	ranking: UniqueDamageRank,
	selfName: string
) {
	const { top, own } = uniqueRankLines( ranking, selfName );
	const listHeight = top.length * ROW_PITCH + (own ? ROW_PITCH + OWN_GAP : 0);
	const height = LIST_TOP + listHeight + FOOT;
	const mark = draw.beginWindow( frame );
	const [x, y] = draw.windowOrigin( frame, {
		name: "UniqueRank",
		initial: [ (frame.w - WIDTH) / 2, Math.max( 0, (frame.h - height) / 3 ), WIDTH, height ],
		id: "window-drag:UniqueRank"
	} );
	const cells = ( values: readonly string[], rowTop: number, color: Color ) =>
		values.forEach( ( value, i ) => {
			const [left, width, hAlign] = COLUMNS[i]!, cell: UiRect = [ x + left, rowTop, width, ROW_PITCH ];
			frame.quads.push(
				...frame.text.quads( value, cell, cell, color, { hAlign, vAlign: 1, overflow: "ellipsis" } )
			);
		} );
	const strip = ( stripTop: number, stripHeight: number, color: Color ) =>
		draw.rect( frame, { r: [ x + ROW_INSET, stripTop, WIDTH - 2 * ROW_INSET, stripHeight ], color } );

	draw.windowBox( frame, {
		tile: portWindowTile(),
		title: `${ranking.uniqueName || "Unique"} defeated`,
		x,
		y,
		width: WIDTH,
		height
	} );
	draw.closeButton( frame, x + WIDTH - CLOSE_RIGHT, y + CLOSE_TOP, "unique-rank-close" );
	cells( HEADER, y + HEADER_TOP, HEADER_COLOR );
	strip( y + LIST_TOP - LIST_RULE_RISE, RULE_HEIGHT, HEADER_COLOR );
	top.forEach( ( line, i ) => {
		const rowTop = y + LIST_TOP + i * ROW_PITCH;
		if ( line.self ) strip( rowTop, ROW_PITCH, SELF_TINT );
		cells( lineCells( line ), rowTop, line.self ? GOLD : frame.white );
	} );
	if ( own ) {
		const rowTop = y + LIST_TOP + top.length * ROW_PITCH + OWN_GAP;
		strip( rowTop - OWN_GAP / 2, RULE_HEIGHT, HEADER_COLOR );
		strip( rowTop, ROW_PITCH, SELF_TINT );
		cells( lineCells( own ), rowTop, GOLD );
	}
	draw.button( frame, {
		id: "unique-rank-ok",
		value: frame.copy( "UIIT_CTL_CONFIRM" ),
		x: x + (WIDTH - BUTTON_WIDTH) / 2,
		y: y + height - BUTTON_RISE,
		width: BUTTON_WIDTH
	} );
	draw.endWindow( frame, mark, "unique-rank" );
}
