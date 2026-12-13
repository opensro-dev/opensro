/*
===========================================================================

attendance-view.ts - the Attendance Calendar window as draw operations

Port-only, not native (#3255). Turns the window's state
(hud/attendance-hud.ts) into a flat list of draw operations; the
renderer (ui.ts) paints them with its ordinary primitives and owns
nothing else of the window. The Calendar tab is the month's grid (the
checked days marked, today highlighted, END on the last day) over the
Check Attendance button; the Rewards tab lists the Continuity and
Accumulation tiers with a Receive button each, every item of a tier on
its own line: its icon (once the item's reference is known), its count
and its name, with a hover area whose tooltip gives the whole name where
the line cuts it short. All times are the feed's server time; the day turns at 04:00 UTC.

===========================================================================
*/

import { emblem, INK, JADE } from "@/engine/foundation/ui/board-art";
import type { AttendanceFeed } from "@/engine/contracts/attendance";
import type { UiRect } from "@/engine/contracts/ui";
import {
	type AttendanceItemName,
	attendanceRewardId,
	attendanceRewardLabel,
	dayChecked,
	tierClaimed,
	tierEarned
} from "@/engine/foundation/gameplay/attendance";
import { iconPath } from "@/engine/foundation/ui/icon";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

type Color = readonly [number, number, number, number];

export const ATTENDANCE_WIDTH = 560;
export const ATTENDANCE_HEIGHT = 480;
const ROW_SKIN = nativeImage( "Media/interface/option/opt_key02.ddj" );
const GRID_COLUMNS = 7;
const CELL_W = 70;
const CELL_H = 44;
// A reward row: the days line, then one line per item (icon, then the
// count and name beside it), then a gap.
const REWARD_ROW_HEAD = 22;
const REWARD_ITEM_LINE = 18;
const REWARD_ICON = 16;
const REWARD_ICON_GAP = 4;
const REWARD_ROW_PAD = 4;
const REWARD_ROW_GAP = 4;
// Where an item's words end: the Receive button's left edge, less a gap.
const REWARD_TEXT_RIGHT = 160;
const RECEIVE_X = 166;
const RECEIVE_W = 64;

const WHITE: Color = [ 1, 1, 1, 1 ];
const GOLD: Color = [ 1, .85, .5, 1 ];
const DIM: Color = [ .72, .72, .72, 1 ];
const CHECKED_WASH: Color = [ .25, .75, .35, .4 ];
const TODAY_WASH: Color = [ 1, .85, .5, .35 ];

/*
================
AttendanceOp

One draw operation, in screen pixels. "tile" repeats its picture over
rect; "image" draws its picture once into rect (an item icon); "rect"
is a flat wash; "hover" is a hit area with no pixels whose id the
tooltip reads (a reward line); "button" is a hit area whose pixels are its
own skinned rect (ui.ts admits the texture and draws it while the
resource lasts). Same shapes as the Job Honor window's, with disabled
buttons.
================
*/
export type AttendanceOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| { readonly kind: "hover"; readonly id: string; readonly label: string; readonly rect: UiRect; }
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
		readonly disabled: boolean;
	};

/*
================
AttendanceViewState

The parts of the state owner's state() this window draws. Declared here,
not imported from the hud: the two are siblings under ui.ts, and the
renderer hands the state across.
================
*/
export interface AttendanceViewState {
	readonly feed: AttendanceFeed | null;
	readonly tab: "calendar" | "rewards";
	readonly selectedDay: number;
	readonly serverNowMs: number;
}

/*
================
AttendanceViewInput

Everything the window reads, in one struct: the screen origin, the option
tile's texture ("" draws no plates), the window's state and the reward
items' display names (the codename where absent).
================
*/
export interface AttendanceViewInput {
	readonly origin: readonly [number, number];
	readonly tile: string;
	readonly state: AttendanceViewState;
	readonly itemName?: AttendanceItemName;
}

/*
================
attendanceMonthText

The month's heading: YYYYMM as YYYY-MM.
================
*/
export function attendanceMonthText( monthKey: number ): string {
	return Math.floor( monthKey / 100 ) + "-" + String( monthKey % 100 ).padStart( 2, "0" );
}

/*
================
attendanceCountdownText

Time to the next day turn as h:mm, by the clock the state runs.
================
*/
export function attendanceCountdownText( feed: AttendanceFeed, serverNowMs: number ): string {
	const minutes = Math.max( 0, Math.floor( (feed.nextResetMs - serverNowMs) / 60_000 ) );
	return Math.floor( minutes / 60 ) + ":" + String( minutes % 60 ).padStart( 2, "0" );
}

/*
================
attendanceView

The whole window's content, back to front: the heading, the two tabs and
the active tab's body.
================
*/
export function attendanceView( input: AttendanceViewInput ): AttendanceOp[] {
	const ops: AttendanceOp[] = [];
	const [ox, oy] = input.origin;
	const state = input.state;
	const feed = state.feed;

	/*
	================
	text

	One line of the window's text, aligned as asked.
	================
	*/
	function text( value: string, rect: UiRect, color: Color, hAlign = 0, vAlign = 0 ) {
		ops.push( { kind: "text", value, rect, color, hAlign, vAlign } );
	}

	/*
	================
	button

	One skinned choice: a tab, Check Attendance, a day or Receive.
	================
	*/
	function button( id: string, label: string, rect: UiRect, selected: boolean, disabled = false, hidden = false ) {
		ops.push( {
			kind: "button",
			id,
			label,
			rect,
			texture: ROW_SKIN,
			color: disabled ? DIM : selected ? GOLD : WHITE,
			selected,
			disabled
		} );
		if ( !hidden ) text( label, rect, disabled ? DIM : selected ? GOLD : WHITE, 1, 1 );
	}

	if ( input.tile ) {
		ops.push( { kind: "tile", path: input.tile, rect: [ ox + 16, oy + 44, ATTENDANCE_WIDTH - 32, 56 ] } );
	}
	ops.push( ...emblem( "medal", ox + 28, oy + 52, GOLD, 2 ) );
	text( "Attendance Calendar", [ ox + 54, oy + 52, 300, 14 ], GOLD );
	if ( feed ) {
		text(
			attendanceMonthText( feed.monthKey ) + " - day " + feed.today + "/" + feed.daysInMonth,
			[ ox + 28, oy + 72, 300, 13 ],
			WHITE
		);
		text(
			"Day turns 04:00 UTC (" + attendanceCountdownText( feed, state.serverNowMs ) + ")",
			[ ox + ATTENDANCE_WIDTH - 328, oy + 72, 300, 13 ],
			DIM,
			2
		);
	}

	button( "attendance-tab:calendar", "Calendar", [ ox + 28, oy + 108, 96, 22 ], state.tab === "calendar" );
	button( "attendance-tab:rewards", "Rewards", [ ox + 128, oy + 108, 96, 22 ], state.tab === "rewards" );

	if ( !feed ) {
		text( "Waiting for the attendance calendar...", [ ox + 28, oy + 190, ATTENDANCE_WIDTH - 56, 14 ], WHITE, 1 );
		return ops;
	}

	if ( state.tab === "calendar" ) {
		const count = Array.from( { length: feed.daysInMonth }, ( _, i ) =>
			dayChecked( feed.checked, i + 1 ) ).filter( Boolean ).length;
		text( count + " / " + feed.daysInMonth + " checked", [ ox + 230, oy + 111, 130, 16 ], JADE, 2 );
		const track = ATTENDANCE_WIDTH - 400;
		ops.push( { kind: "rect", rect: [ ox + 370, oy + 117, track, 5 ], color: INK } );
		if ( count ) {
			ops.push( {
				kind: "rect",
				rect: [ ox + 370, oy + 117, Math.round( track * count / feed.daysInMonth ), 5 ],
				color: JADE
			} );
		}
		const gridX = ox + 28 + Math.floor( (ATTENDANCE_WIDTH - 56 - GRID_COLUMNS * CELL_W) / 2 );
		const gridY = oy + 140;
		for ( let day = 1; day <= feed.daysInMonth; day++ ) {
			const col = (day - 1) % GRID_COLUMNS, row = Math.floor( (day - 1) / GRID_COLUMNS );
			const rect: UiRect = [ gridX + col * CELL_W, gridY + row * (CELL_H + 4), CELL_W - 4, CELL_H ];
			const checked = dayChecked( feed.checked, day );
			button( "attendance-day:" + day, String( day ), rect, state.selectedDay === day, false, true );
			ops.push( { kind: "rect", rect, color: INK } );
			if ( checked && day !== feed.daysInMonth ) {
				ops.push( ...emblem( "check", rect[0] + rect[2] - 16, rect[1] + 7, JADE ) );
			}
			if ( state.selectedDay === day || day === feed.today ) {
				ops.push( {
					kind: "rect",
					rect: [ rect[0], rect[1], rect[2], 2 ],
					color: state.selectedDay === day ? JADE : GOLD
				} );
			}
			if ( checked ) {
				ops.push( { kind: "rect", rect, color: CHECKED_WASH } );
			}
			if ( day === feed.today ) {
				ops.push( { kind: "rect", rect, color: TODAY_WASH } );
			}
			text( String( day ), [ rect[0] + 6, rect[1] + 4, 28, 13 ], day === feed.today ? GOLD : WHITE );
			if ( checked ) {
				text( "Checked", [ rect[0], rect[1] + 24, rect[2], 13 ], WHITE, 1 );
			} else if ( day === feed.daysInMonth ) {
				text( "END", [ rect[0], rect[1] + 24, rect[2], 13 ], GOLD, 1 );
			}
			if ( checked && day === feed.daysInMonth ) {
				text( "END", [ rect[0] + 30, rect[1] + 4, 34, 13 ], GOLD, 2 );
			}
		}
		const todayChecked = dayChecked( feed.checked, feed.today );
		if ( state.selectedDay >= 1 && state.selectedDay <= feed.daysInMonth ) {
			const selected = state.selectedDay;
			const status = dayChecked( feed.checked, selected ) ?
				"checked" :
				selected > feed.today ?
				"not yet" :
				"not checked";
			text( "Day " + selected + ": " + status, [ ox + 28, oy + ATTENDANCE_HEIGHT - 76, 300, 13 ], WHITE );
		}
		button(
			"attendance-check-in",
			"Check Attendance",
			[ ox + ATTENDANCE_WIDTH - 188, oy + ATTENDANCE_HEIGHT - 80, 160, 26 ],
			false,
			todayChecked
		);
		text(
			todayChecked ? "Today is checked." : "Today is not checked yet.",
			[ ox + 28, oy + ATTENDANCE_HEIGHT - 52, 300, 13 ],
			todayChecked ? DIM : GOLD
		);
	} else {
		const columns = [
			{
				id: "continuity" as const,
				title: "Continuity",
				rule: "(days in a row, resets if you miss a day)",
				tiers: feed.continuityTiers,
				claimed: feed.continuityClaimed
			},
			{
				id: "accumulation" as const,
				title: "Accumulation",
				rule: "(total days)",
				tiers: feed.accumulationTiers,
				claimed: feed.accumulationClaimed
			}
		];
		columns.forEach( ( column, index ) => {
			const x = ox + 28 + index * 252;
			text( column.title, [ x, oy + 140, 236, 14 ], GOLD );
			text( column.rule, [ x, oy + 155, 236, 13 ], DIM );
			let y = oy + 174;
			column.tiers.forEach( ( tier, i ) => {
				const received = tierClaimed( column.claimed, i );
				const height = REWARD_ROW_HEAD + tier.rewards.length * REWARD_ITEM_LINE + REWARD_ROW_PAD;
				ops.push( { kind: "rect", rect: [ x, y, 236, height ], color: [ 0, 0, 0, .25 ] } );
				text( tier.days + " days", [ x + 8, y + 4, 90, 13 ], WHITE );
				tier.rewards.forEach( ( reward, line ) => {
					const ly = y + REWARD_ROW_HEAD + line * REWARD_ITEM_LINE;
					const icon = iconPath( reward.icon );
					if ( icon ) {
						ops.push( { kind: "image", path: icon, rect: [ x + 8, ly, REWARD_ICON, REWARD_ICON ] } );
					}
					const tx = x + 8 + REWARD_ICON + REWARD_ICON_GAP;
					const label = attendanceRewardLabel( reward, input.itemName );
					text( label, [ tx, ly + 2, REWARD_TEXT_RIGHT - (tx - x), 13 ], DIM );
					ops.push( {
						kind: "hover",
						id: attendanceRewardId( column.id, i, line ),
						label,
						rect: [ x + 8, ly, REWARD_TEXT_RIGHT - 8, REWARD_ITEM_LINE ]
					} );
				} );
				button(
					"attendance-claim:" + column.id + ":" + i,
					received ? "Received" : "Receive",
					[ x + RECEIVE_X, y + 10, RECEIVE_W, 24 ],
					false,
					received || !tierEarned( feed, column.id, i )
				);
				y += height + REWARD_ROW_GAP;
			} );
		} );
	}
	return ops;
}

/*
================
attendancePictures

Every picture the window may draw this frame, for the window's resource
admission: the plates, the reward icons and the buttons' skin.
================
*/
export function attendancePictures( ops: readonly AttendanceOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" || op.kind === "image" ) out.add( op.path );
		else if ( op.kind === "button" && op.texture ) out.add( op.texture );
	}
	return [ ...out ];
}
