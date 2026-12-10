/*
===========================================================================

achievement-page-view.ts - the Title window's Achievement page as draw operations

The later client's achievements (#6176), shipped on: the Title window's
second tab, drawn from the same v1.696 title_main.2dt as the title page
(hud/title-window-view.ts owns the window and its tabs; this module owns
page 400 and its category column 130). Its input is the worker's feed
(contracts/achievement-window.ts), the picked achievement, the chosen
category and the first visible row.

The page's controls, read from the layout:

  - 404/405: the header strip and its "Achievement Complete" caption;
    411/412/416/417: the completion bar (title_gage, cut to the share
    of listed achievements completed) and its "%d %%".
  - 409/407/406: the list's menu bar and its Name and Description
    headers.
  - 500 + 10 * i, seven title_list slots: x01 the lock mark
    (quickparty_move_unlock), x02 the name, x03 the category's mini
    icon, x04 the status.
  - 401/402/413: the description box; 414 the list's scrollbar.
  - 130: the category column, 137 every achievement (the Summary
    button), 131-135 categories 0-4 (_RefAchievement's category byte:
    0 general, 2 unique, 3 matches, 4 event).

The v1.696 client's own strings name the states, the headers and each
condition's line (foundation/gameplay/achievement-format.ts). Two
choices are the port's, the binary's page painter not yet read: a
locked achievement lists greyed with its lock mark, and an in-progress
one shows its rate in the status column; the description box lists
the name, the period, the requirements with their progress and the
reward titles, cut at the box's last line.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	ACHIEVEMENT_COMPLETED,
	ACHIEVEMENT_IMPOSSIBLE,
	ACHIEVEMENT_LOCKED,
	type AchievementRow,
	type AchievementWindowFeed
} from "@/engine/contracts/achievement-window";
import {
	achievementCopy,
	achievementRate,
	completionRate,
	conditionLine,
	periodText
} from "@/engine/foundation/gameplay/achievement-format";
import { titleLabel } from "@/engine/foundation/gameplay/title-format";
import { GOLD, GREY, type Color, type LayoutOp, type LayoutPainter, WHITE } from "./layout-painter";

// The visible slots and their control ids (500 + 10 * i).
export const ACHIEVEMENT_PAGE_ROWS = 7;
const FIRST_SLOT = 500;
const SLOT_STRIDE = 10;
// A slot's lock mark, name, mini icon and status below its own id.
const SLOT_LOCK = 1;
const SLOT_NAME = 2;
const SLOT_ICON = 3;
const SLOT_STATUS = 4;
// The category every achievement lists under (the Summary button).
export const ACHIEVEMENT_CATEGORY_ALL = 6;
// The column's buttons, top to bottom, and the category each chooses.
const CATEGORY_BUTTONS = [
	[ "130/137", ACHIEVEMENT_CATEGORY_ALL ],
	[ "130/131", 0 ],
	[ "130/132", 1 ],
	[ "130/133", 2 ],
	[ "130/134", 3 ],
	[ "130/135", 4 ]
] as const;
// The mini icons by category byte, and their greyed face for a locked row.
const MINI_ICONS = [ "all", "quest", "unique", "match", "event" ] as const;
const MINI_ICON_STEM = "interface/title/title_icon_mini_";
const MINI_ICON_GREY = "_gray";
const LOCK_STEM = "interface/ifcommon/quickparty_move_unlock.ddj";
// The page's controls (title_main.2dt keys).
const CATEGORY_COLUMN = "130";
const PAGE = "400";
const HEAD_RING = "400/404";
const COMPLETE_LABEL = "400/405";
const RATE_TILE = "400/411";
const RATE_RING = "400/412";
const RATE_GAUGE = "400/416";
const RATE_TEXT = "400/417";
const MENU_BAR = "400/409";
const NAME_HEADER = "400/407";
const DESC_HEADER = "400/406";
const DESC_RING = "400/401";
const DESC_TILE = "400/402";
const DESC_BODY = "400/413";
const LIST_SCROLL = "400/414";
// The description box's line pitch (the 12-pixel UI font's line box)
// and its text inset.
const LINE_PITCH = 15;
const BODY_INSET = 4;
const PERCENT = 100;
// Port-only: why an Unavailable achievement cannot advance here. Only
// the trade kinds (21, 22: the later client's consignment and target
// trade jobs) read unavailable; two short lines fit the box's width.
const UNAVAILABLE_LINES = [ "Unavailable here: it counts", "the later client's trade jobs." ] as const;

// The window's control ids (title-window-hud.ts routes them).
export const ACHIEVEMENT_PAGE_ROW = "title-window-feat:";
export const ACHIEVEMENT_PAGE_CATEGORY = "title-window-feat-category:";
export const ACHIEVEMENT_PAGE_SCROLL = "title-window-feat-scroll";

/*
================
AchievementPageInput

The feed (null while the shard has sent no answer), the picked
achievement's id, the chosen category, the first visible row, and the
wall clock the period is read against.
================
*/
export interface AchievementPageInput {
	readonly feed: AchievementWindowFeed | null;
	readonly selectedId: number;
	readonly category: number;
	readonly firstRow: number;
	readonly nowMs: number;
}

/*
================
AchievementPageView

The page's operations go into the painter; the list's geometry and
the ids its visible rows carried come back.
================
*/
export interface AchievementPageView {
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
	readonly ids: readonly number[];
}

/*
================
DescLine
================
*/
interface DescLine {
	readonly value: string;
	readonly color: Color;
}

/*
================
achievementRowsIn

The achievements one category lists, in the table's order.
================
*/
export function achievementRowsIn( rows: readonly AchievementRow[], category: number ): AchievementRow[] {
	return rows.filter( row => category === ACHIEVEMENT_CATEGORY_ALL || row.category === category );
}

/*
================
statusText

The status column: Finished, Unavailable, or the rate.
================
*/
function statusText( row: AchievementRow, copy: ( key: string ) => string ): string {
	if ( row.state === ACHIEVEMENT_COMPLETED ) {
		return achievementCopy( copy, "UIIT_STT_ACHIEVEMENT_COMPLETE", "Finished" );
	}
	if ( row.state === ACHIEVEMENT_IMPOSSIBLE ) {
		return achievementCopy( copy, "UIIT_STT_ACHIEVE_IMPOSSIBLE", "Unavailable" );
	}
	return achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_RATE", "%d %%" )
		.replace( "%d", String( achievementRate( row ) ) )
		.replace( "%%", "%" );
}

/*
================
descriptionLines

The picked achievement's box: its name, its period, why it is
unavailable (when it is), its requirements with their progress, and
its reward titles.
================
*/
function descriptionLines( row: AchievementRow, nowMs: number, copy: ( key: string ) => string ): DescLine[] {
	const lines: DescLine[] = [ { value: row.name, color: GOLD } ];
	const period = achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_PERIOD", "Time Period" );
	lines.push( { value: `${period}: ${periodText( row, nowMs, copy )}`, color: GREY } );
	if ( row.state === ACHIEVEMENT_IMPOSSIBLE ) {
		for ( const value of UNAVAILABLE_LINES ) lines.push( { value, color: GREY } );
	}
	lines.push( {
		value: achievementCopy( copy, "UIIT_STT_ACHIEVE_COMPLETE_CONDITION", "Requirements" ),
		color: GOLD
	} );
	for ( const condition of row.conditions ) {
		const done = condition.progress >= condition.required;
		lines.push( { value: conditionLine( condition, copy ), color: done ? GREY : WHITE } );
	}
	if ( row.rewards.length === 0 ) return lines;
	lines.push( { value: achievementCopy( copy, "UIIT_STT_ACHIEVE_COMPLETE_REWARD", "Reward" ), color: GOLD } );
	const format = achievementCopy( copy, "UIIT_STT_ACHIEVE_COMPLETE_REWARD_2", "Achievement Reward: %s" );
	for ( const reward of row.rewards ) {
		const name = titleLabel( reward.format ) || `Title ${reward.titleId}`;
		lines.push( { value: format.replace( "%s", name ), color: WHITE } );
	}
	return lines;
}

/*
================
drawHeader

The header strip, its caption, and the completion bar over the listed
achievements.
================
*/
function drawHeader( p: LayoutPainter, listed: readonly AchievementRow[], copy: ( key: string ) => string ) {
	p.picture( HEAD_RING );
	p.label( COMPLETE_LABEL, achievementCopy( copy, "UIIT_STT_ACHIEVE_COMPLETE", "Achievement Complete" ), GOLD );
	p.picture( RATE_TILE );
	p.picture( RATE_RING );
	const rate = completionRate( listed );
	const gauge = p.node( RATE_GAUGE ), bar = p.at( gauge );
	// Always pushed, at no width while nothing is complete: the warm art
	// (titleWindowWarmArt) reads the gauge from the empty page.
	const cut: UiRect = [ bar[0], bar[1], Math.round( bar[2] * rate / PERCENT ), bar[3] ];
	p.ops.push( { kind: "image", path: p.art( gauge.texture ), rect: cut } );
	p.label( RATE_TEXT, `${rate}%`, WHITE, 1 );
}

/*
================
drawSlot

One listed achievement: the slot (held when picked), the lock mark of
a locked one, its category's mini icon, its name and its status.
================
*/
function drawSlot(
	p: LayoutPainter,
	row: AchievementRow,
	slot: number,
	held: boolean,
	copy: ( key: string ) => string
) {
	const id = FIRST_SLOT + slot * SLOT_STRIDE;
	const slotKey = `${PAGE}/${id}`;
	const locked = row.state === ACHIEVEMENT_LOCKED;
	p.button( slotKey, ACHIEVEMENT_PAGE_ROW + slot, "", true, held );
	const icon = MINI_ICONS[row.category] ?? MINI_ICONS[0];
	const face = locked ? MINI_ICON_GREY : "";
	p.ops.push( {
		kind: "image",
		path: p.art( MINI_ICON_STEM + icon + face + ".ddj" ),
		rect: p.at( p.node( `${slotKey}/${id + SLOT_ICON}` ) )
	} );
	if ( locked ) {
		p.ops.push( {
			kind: "image",
			path: p.art( LOCK_STEM ),
			rect: p.at( p.node( `${slotKey}/${id + SLOT_LOCK}` ) )
		} );
	}
	const nameColor = locked ? GREY : held ? GOLD : WHITE;
	p.label( `${slotKey}/${id + SLOT_NAME}`, row.name, nameColor );
	const done = row.state === ACHIEVEMENT_COMPLETED;
	p.label( `${slotKey}/${id + SLOT_STATUS}`, statusText( row, copy ), done ? GOLD : GREY, 1 );
}

/*
================
drawDescription

The picked achievement's lines in the description box, cut at its
last whole line.
================
*/
function drawDescription( p: LayoutPainter, row: AchievementRow, nowMs: number, copy: ( key: string ) => string ) {
	const body = p.at( p.node( DESC_BODY ) );
	const room = Math.floor( (body[3] - 2 * BODY_INSET) / LINE_PITCH );
	descriptionLines( row, nowMs, copy ).slice( 0, room ).forEach( ( line, i ) => {
		const rect: UiRect = [
			body[0] + BODY_INSET,
			body[1] + BODY_INSET + i * LINE_PITCH,
			body[2] - 2 * BODY_INSET,
			LINE_PITCH
		];
		p.caption( line.value, rect, line.color, 0 );
	} );
}

/*
================
achievementPageView

Page 400 and its category column into the painter's operations.
================
*/
export function achievementPageView(
	p: LayoutPainter,
	input: AchievementPageInput,
	copy: ( key: string ) => string
): AchievementPageView {
	const listed = achievementRowsIn( input.feed?.rows ?? [], input.category );
	const firstRow = Math.min( input.firstRow, Math.max( 0, listed.length - ACHIEVEMENT_PAGE_ROWS ) );
	const visible = listed.slice( firstRow, firstRow + ACHIEVEMENT_PAGE_ROWS );

	p.picture( CATEGORY_COLUMN );
	for ( const [key, category] of CATEGORY_BUTTONS ) {
		p.button( key, ACHIEVEMENT_PAGE_CATEGORY + category, "", true, input.category === category );
	}
	p.picture( PAGE );
	drawHeader( p, listed, copy );
	p.picture( MENU_BAR );
	p.label( NAME_HEADER, achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_NAME", "Name" ), GOLD, 1 );
	p.label( DESC_HEADER, achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_DESC", "Description" ), GOLD, 1 );
	p.picture( DESC_RING );
	p.picture( DESC_TILE );

	visible.forEach( ( row, i ) => drawSlot( p, row, i, row.id === input.selectedId, copy ) );
	const slotRect = p.at( p.node( `${PAGE}/${FIRST_SLOT}` ) );
	const list: UiRect = [ slotRect[0], slotRect[1], slotRect[2], slotRect[3] * ACHIEVEMENT_PAGE_ROWS ];
	if ( listed.length > ACHIEVEMENT_PAGE_ROWS ) {
		const bar: LayoutOp = {
			kind: "scrollbar",
			id: ACHIEVEMENT_PAGE_SCROLL,
			rect: p.at( p.node( LIST_SCROLL ) ),
			total: listed.length,
			page: ACHIEVEMENT_PAGE_ROWS,
			// chatScrollbar's value names rows below the thumb.
			value: listed.length - ACHIEVEMENT_PAGE_ROWS - firstRow
		};
		p.ops.push( bar );
	}

	const picked = listed.find( row => row.id === input.selectedId );
	if ( picked ) drawDescription( p, picked, input.nowMs, copy );

	return {
		list: { rect: list, total: listed.length, page: ACHIEVEMENT_PAGE_ROWS },
		ids: visible.map( row => row.id )
	};
}
