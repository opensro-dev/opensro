/*
===========================================================================

v1696-attendance-window.ts - the Attendance Calendar, later skin

Port-only, not native (v1.696 interface, #5118): with the Experimental
v1.696 interface row on, the attendance window (nifattendanceevent.2dt,
CNIFAttendanceEvent, loaded at 0x80ba20) draws from its published layout
instead of the port's own chrome, over the same attendance state and
click ids. The month header is the exe-formatted art the v1.696 code
builds (0xd27090, 0xd4b450): year digits, a two-digit month count and
the month's name.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	attendanceRewardId,
	attendanceTierLabel,
	dayChecked,
	tierClaimed,
	tierEarned
} from "@/engine/foundation/gameplay/attendance";
import type { AttendanceColumn, AttendanceItemName } from "@/engine/foundation/gameplay/attendance";
import { iconPath } from "@/engine/foundation/ui/icon";
import type { AttendanceFeed, AttendanceTier } from "@/engine/contracts/attendance";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiFrame } from "../frame/frame-contract";
import type { ResLayoutWindow } from "../res-layout/res-layout";
import type { V1696Windows } from "./v1696-windows";

// nifattendanceevent.2dt: the close 8, the calendar / reward tabs 4 / 5
// and the month arrows 6 / 7 (the owner has no month browsing).
const ATTENDANCE_CLOSE = "8", ATTENDANCE_TABS = [ "4", "5" ] as const;
const MONTH_ARROW_LEFT = "6", MONTH_ARROW_RIGHT = "7";
// The header: four year digits 11..14, the month count 15 / 16 and the
// month name 17, all exe-formatted art (0xd27090, 0xd4b450).
const YEAR_DIGITS = [ "11", "12", "13", "14" ] as const;
const MONTH_TENS = "15", MONTH_ONES = "16", MONTH_NAME = "17";
const MONTH_ART = "interface/event/summer_";
// The calendar 1 and the rewards 2, each shown for its tab.
const CALENDAR = "1", REWARDS = "2";
// The check-in button (1/10) and the day slots: 35 CNIFDaySlot children
// whose authored ids 101..135 run row-major (row y, then column x), the
// columns from Sunday.
const CHECK_IN = "1/10", DAY_FIRST = 101, DAY_CELLS = 35, DAY_COLUMNS = 7;
// One day slot's children: the select box 90, the stamp 91, the digit
// art 92 / 93, the start icon 94 and the end icon 95.
const SLOT_SELECT = "90", SLOT_STAMP = "91", SLOT_TENS = "92", SLOT_ONES = "93", SLOT_START = "94", SLOT_END = "95";
// The rewards: continuity rows 1101..1105 and accumulation rows
// 2101..2105, each with the days text 265, the item slot 266 and the Get
// button 283; the column titles are the keyed statics 262/395, 263/397.
const REWARD_ROWS: Readonly<Record<AttendanceColumn, readonly string[]>> = {
	continuity: [ "2/1101", "2/1102", "2/1103", "2/1104", "2/1105" ],
	accumulation: [ "2/2101", "2/2102", "2/2103", "2/2104", "2/2105" ]
};
const REWARD_DAYS = "265", REWARD_SLOT = "266", REWARD_GET = "283";
// The v1.150 view's day word on a reward row.
const REWARD_DAYS_WORD = " days";
// The v1.150 view's received marking; the later table has no such key.
const RECEIVED_WORD = "Received";
// Today reads as the v1.150 highlight: a gold tint over the slot's art.
const TODAY_TINT: readonly [number, number, number, number] = [ 1, .85, .5, 1 ];
const DIM_TINT: readonly [number, number, number, number] = [ .5, .5, .5, 1 ];
const MONTH_NAMES = [
	"jan",
	"feb",
	"mar",
	"apr",
	"may",
	"jun",
	"jul",
	"aug",
	"sep",
	"oct",
	"nov",
	"dec"
] as const;

/*
================
AttendanceViewState

The attendance state fields this window reads.
================
*/
interface AttendanceViewState {
	readonly feed: AttendanceFeed | null;
	readonly tab: "calendar" | "rewards";
	readonly selectedDay: number;
}

/*
================
V1696AttendanceInput
================
*/
export interface V1696AttendanceInput {
	readonly windows: V1696Windows;
	readonly copy: ( key: string ) => string;
	readonly state: AttendanceViewState;
	// The reward items' display names (the codename where absent).
	readonly itemName?: AttendanceItemName;
}

/*
================
AttendanceView
================
*/
interface AttendanceView {
	readonly frame: UiFrame;
	readonly input: V1696AttendanceInput;
	readonly window: ResLayoutWindow;
	readonly rect: UiRect;
}

/*
================
placedRect
================
*/
function placedRect( view: AttendanceView, key: string ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.rect[0] + r[0] - root[0], view.rect[1] + r[1] - root[1], r[2], r[3] ];
}

/*
================
interaction

The control is registered here, not through the layout's id, so its
disabled and selected semantics survive the layout's hit box.
================
*/
function interaction(
	view: AttendanceView,
	key: string,
	id: string,
	label: string,
	options: { readonly disabled?: boolean; readonly selected?: boolean; } = {}
) {
	view.frame.controls.push( {
		id,
		label,
		rect: placedRect( view, key ),
		kind: "button",
		disabled: options.disabled,
		selected: options.selected
	} );
	view.window.setStates( key, {
		focus: !options.disabled && view.frame.hover === id,
		press: !options.disabled && view.frame.pressed === id && view.frame.hover === id
	} );
	view.window.setTint( key, options.disabled ? DIM_TINT : null );
}

/*
================
caption

The layout renderer draws control art; the owner draws the words.
================
*/
function caption( view: AttendanceView, key: string, label: string ) {
	const r = placedRect( view, key );
	view.frame.quads.push(
		...view.frame.text.quads( label, r, view.frame.full, view.frame.white, {
			hAlign: 1,
			vAlign: 1,
			overflow: "clip"
		} )
	);
}

/*
================
drawV1696Attendance

The later window over the same attendance state and ids. False while
the skin is off, the layout is still loading or no feed has arrived;
the caller then draws the v1.150 window for this frame.
================
*/
export function drawV1696Attendance( frame: UiFrame, input: V1696AttendanceInput ): boolean {
	const feed = input.state.feed;
	if ( !feed ) return false;
	const window = input.windows.window( "nifattendanceevent" );
	if ( !window ) return false;
	const rect = input.windows.place( frame, "v1696-attendance", window.layout );
	const view: AttendanceView = { frame, input, window, rect };
	configureWindow( view );
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	windowContent( view );
	const foregroundQuads = frame.quads.splice( quadStart );
	const foregroundPaths = frame.paths.splice( pathStart );
	const foregroundControls = frame.controls.splice( controlStart );
	window.draw( frame, rect[0], rect[1] );
	frame.quads.push( ...foregroundQuads );
	frame.paths.push( ...foregroundPaths );
	frame.controls.push( ...foregroundControls );
	return true;
}

/*
================
configureWindow

The shell's armed state: the close control, the tabs, the month header
art, and the active tab's page.
================
*/
function configureWindow( view: AttendanceView ) {
	const win = view.window, state = view.input.state;
	win.setId( ATTENDANCE_CLOSE, panelCloseId( "Attendance Calendar" ) );
	win.setId( ATTENDANCE_TABS[0], "attendance-tab:calendar" );
	win.setId( ATTENDANCE_TABS[1], "attendance-tab:rewards" );
	win.setChecked( ATTENDANCE_TABS[0], state.tab === "calendar" );
	win.setChecked( ATTENDANCE_TABS[1], state.tab === "rewards" );
	// The owner has no month browsing: the arrows stay hidden.
	win.hide( MONTH_ARROW_LEFT );
	win.hide( MONTH_ARROW_RIGHT );
	const feed = state.feed!;
	const year = String( Math.floor( feed.monthKey / 100 ) ).padStart( 4, "0" );
	for ( const [i, key] of YEAR_DIGITS.entries() ) {
		win.setImage( key, MONTH_ART + "year_" + year[i] + ".ddj" );
	}
	const month = feed.monthKey % 100;
	win.setImage( MONTH_TENS, MONTH_ART + "count_" + Math.floor( month / 10 ) + ".ddj" );
	win.setImage( MONTH_ONES, MONTH_ART + "count_" + month % 10 + ".ddj" );
	win.setImage( MONTH_NAME, MONTH_ART + MONTH_NAMES[month - 1] + ".ddj" );
	win.show( CALENDAR, state.tab === "calendar" );
	win.show( REWARDS, state.tab === "rewards" );
	if ( state.tab === "calendar" ) configureCalendar( view );
	else configureRewards( view );
}

/*
================
configureCalendar

The 35 CNIFDaySlot cells: day d sits in cell firstWeekday + d - 1, the
weekday of the month's first day (UTC). Inference: a 31-day month
starting late wraps cells 35+ to the start of the first row, which the
leading empty cells happen to leave free.
================
*/
function configureCalendar( view: AttendanceView ) {
	const feed = view.input.state.feed!;
	const firstWeekday = new Date( Date.UTC( Math.floor( feed.monthKey / 100 ), feed.monthKey % 100 - 1, 1 ) )
		.getUTCDay();
	for ( let i = 0; i < DAY_CELLS; i++ ) {
		const day = i - firstWeekday + 1;
		configureDay( view, CALENDAR + "/" + (DAY_FIRST + i), i, day < 1 ? day + DAY_CELLS : day );
	}
}

/*
================
configureDay

One cell: an out-of-month day hides everything, a day shows its digit
art (holiday art on the Sunday column — inference: the per-slot holiday
flag at +0x345 covers the rest day), the stamp, the select box and the
last day's end mark.
================
*/
function configureDay( view: AttendanceView, key: string, cell: number, day: number ) {
	const win = view.window, state = view.input.state, feed = state.feed!;
	const slot = key + "/";
	const inMonth = day >= 1 && day <= feed.daysInMonth;
	if ( !inMonth ) {
		for ( const child of win.control( key )!.children ) win.hide( child );
		win.setTint( key, null );
		return;
	}
	const art = MONTH_ART + (cell % DAY_COLUMNS === 0 ? "holiday_" : "day_");
	win.hide( slot + SLOT_START );
	win.show( slot + SLOT_TENS );
	win.setImage( slot + SLOT_TENS, art + (day < 10 ? day : Math.floor( day / 10 )) + ".ddj" );
	win.show( slot + SLOT_ONES, day >= 10 );
	win.setImage( slot + SLOT_ONES, art + day % 10 + ".ddj" );
	win.show( slot + SLOT_STAMP, dayChecked( feed.checked, day ) );
	win.show( slot + SLOT_SELECT, state.selectedDay === day );
	win.show( slot + SLOT_END, day === feed.daysInMonth );
	// The v1.150 view highlights today's cell; the later skin tints the
	// authored slot art gold (inference: no later face was traced).
	win.setTint( key, day === feed.today ? TODAY_TINT : null );
}

/*
================
configureRewards

The two columns' rows: the days line, the Get button (enabled exactly as
the v1.150 view: a tier already received or not yet earned is inert),
and rows past the tier count hidden.
================
*/
function configureRewards( view: AttendanceView ) {
	for ( const column of [ "continuity", "accumulation" ] as const ) configureRewardColumn( view, column );
}

/*
================
configureRewardColumn
================
*/
function configureRewardColumn( view: AttendanceView, column: AttendanceColumn ) {
	const win = view.window, feed = view.input.state.feed!;
	const tiers = column === "continuity" ? feed.continuityTiers : feed.accumulationTiers;
	for ( const [index, row] of REWARD_ROWS[column].entries() ) {
		win.show( row, index < tiers.length );
		const tier = tiers[index];
		if ( !tier ) continue;
		win.setText( row + "/" + REWARD_DAYS, tier.days + REWARD_DAYS_WORD );
	}
}

/*
================
windowContent

The words over the drawn art: the tab and close labels come armed, so
only the day cells, the check-in button and the reward rows draw here.
================
*/
function windowContent( view: AttendanceView ) {
	const win = view.window, state = view.input.state;
	caption( view, ATTENDANCE_TABS[0], view.input.copy( win.control( ATTENDANCE_TABS[0] )!.textKey ) );
	caption( view, ATTENDANCE_TABS[1], view.input.copy( win.control( ATTENDANCE_TABS[1] )!.textKey ) );
	if ( state.tab === "calendar" ) {
		calendarContent( view );
		return;
	}
	for ( const column of [ "continuity", "accumulation" ] as const ) rewardColumnContent( view, column );
}

/*
================
rewardColumnContent
================
*/
function rewardColumnContent( view: AttendanceView, column: AttendanceColumn ) {
	const feed = view.input.state.feed!;
	const tiers = column === "continuity" ? feed.continuityTiers : feed.accumulationTiers;
	const claimed = column === "continuity" ? feed.continuityClaimed : feed.accumulationClaimed;
	for ( const [index, row] of REWARD_ROWS[column].entries() ) {
		const tier = tiers[index];
		if ( !tier ) continue;
		rewardRowContent(
			view,
			row,
			column,
			index,
			tier,
			tierClaimed( claimed, index ),
			tierEarned( feed, column, index )
		);
	}
}

/*
================
calendarContent

The day cells' click controls and the check-in button.
================
*/
function calendarContent( view: AttendanceView ) {
	const win = view.window, state = view.input.state, feed = state.feed!;
	const firstWeekday = new Date( Date.UTC( Math.floor( feed.monthKey / 100 ), feed.monthKey % 100 - 1, 1 ) )
		.getUTCDay();
	for ( let i = 0; i < DAY_CELLS; i++ ) {
		const day = i - firstWeekday + 1;
		const cellDay = day < 1 ? day + DAY_CELLS : day;
		if ( cellDay < 1 || cellDay > feed.daysInMonth ) continue;
		interaction( view, CALENDAR + "/" + (DAY_FIRST + i), "attendance-day:" + cellDay, String( cellDay ), {
			selected: state.selectedDay === cellDay
		} );
	}
	const checkIn = win.control( CHECK_IN )!;
	const label = view.input.copy( checkIn.textKey );
	interaction( view, CHECK_IN, "attendance-check-in", label, { disabled: dayChecked( feed.checked, feed.today ) } );
	caption( view, CHECK_IN, label );
}

/*
================
rewardSlotIcon

The tier's first item's icon in the row's item slot 266, once the
item's reference has arrived; the slot stays empty until then.
================
*/
function rewardSlotIcon( view: AttendanceView, row: string, tier: AttendanceTier ) {
	const icon = iconPath( tier.rewards[0]?.icon );
	if ( !icon || !view.window.control( row + "/" + REWARD_SLOT ) ) return;
	view.frame.paths.push( icon );
	if ( !view.frame.resources.has( icon ) ) return;
	view.frame.quads.push( {
		rect: placedRect( view, row + "/" + REWARD_SLOT ),
		texture: icon,
		uv: [ 0, 0, 1, 1 ],
		color: view.frame.white,
		clip: view.frame.full
	} );
}

/*
================
rewardRowContent

One reward row's words: the Get caption (the port's Received marking for
a claimed tier), the first item's icon in the row's item slot 266, and
the tier's items with their counts and names on one line under the days
(cut with an ellipsis where the row ends), so the row says everything it
pays though the slot holds one icon. Hovering the slot names its item;
hovering the line lists every item whole, so a name the ellipsis cut is
readable.
================
*/
function rewardRowContent(
	view: AttendanceView,
	row: string,
	column: AttendanceColumn,
	index: number,
	tier: AttendanceTier,
	received: boolean,
	earned: boolean
) {
	const win = view.window;
	const get = placedRect( view, row + "/" + REWARD_GET );
	const label = received ? RECEIVED_WORD : view.input.copy( win.control( row + "/" + REWARD_GET )!.textKey );
	interaction( view, row + "/" + REWARD_GET, "attendance-claim:" + column + ":" + index, label, {
		disabled: received || !earned
	} );
	caption( view, row + "/" + REWARD_GET, label );
	rewardSlotIcon( view, row, tier );
	const first = tier.rewards[0];
	if ( first && win.control( row + "/" + REWARD_SLOT ) ) {
		view.frame.controls.push( {
			id: attendanceRewardId( column, index, 0 ),
			label: view.input.itemName ? view.input.itemName( first ) : first.codename,
			rect: placedRect( view, row + "/" + REWARD_SLOT ),
			kind: "region"
		} );
	}
	const days = placedRect( view, row + "/" + REWARD_DAYS );
	const tierLabel = attendanceTierLabel( tier, view.input.itemName );
	const line: UiRect = [ days[0], days[1] + days[3] + 1, get[0] - 4 - days[0], 12 ];
	view.frame.controls.push( {
		id: attendanceRewardId( column, index ),
		label: tierLabel,
		rect: line,
		kind: "region"
	} );
	view.frame.quads.push(
		...view.frame.text.quads(
			tierLabel,
			line,
			view.frame.full,
			view.frame.white,
			{
				vAlign: 1,
				overflow: "ellipsis"
			}
		)
	);
}
