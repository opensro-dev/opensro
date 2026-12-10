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
    of the category's achievements completed) and its "%d %%".
  - 409/407/406: the list's menu bar and its Name and Description
    headers.
  - 500 + 10 * i, seven title_list slots: x01 the lock mark
    (quickparty_move_unlock), x02 the name, x03 the category's mini
    icon, x04 the status.
  - 401/402/413: the description box; 414 the list's scrollbar.
  - 140: the category column the later client shows on this page
    (0xe26fe0; the Title page shows 130): 131-135 categories 0-4
    (_RefAchievement's category byte: 0 general, 1 quest, 2 unique,
    3 matches, 4 event) and 136 the summary (0xe26da0).

How the later client draws them (v1.696 client):

  - The page opens on category 0 (0xe2a930). A category lists its own
    achievements; the summary lists the completed ones of every
    category (0xe2acb0). The bar counts the category's achievements,
    the summary's counting all of them (0xe2a960).
  - A row (0xe29ab0): the name white once completed, dimmed before.
    A row never begun shows the lock mark and no icon; an open or
    unavailable one the category's grey mini icon; a completed one
    its coloured icon. The status column reads "Available" on a
    completed row (UIIT_STT_ACHIEVE_UI_COMPLETE_POSSIBLE, the
    reward's title being there to wear) and "Unavailable" on one
    that cannot be done; else it is empty.
  - The description box (0xe2a220): "<name>", "Requirements" and each
    condition's line with its mark (achievement-format.ts), a blank
    line, "Reward" and the reward title as the title list words it
    ("[Name]" in the name's place), or "Nothing". The box shows no
    time period.

Port-only: an unavailable achievement's box says why under its
requirements, cut at the box's last line.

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
	completionRate,
	conditionLine,
	rateText
} from "@/engine/foundation/gameplay/achievement-format";
import { type Color, type LayoutOp, type LayoutPainter, WHITE } from "./layout-painter";

// The visible slots and their control ids (500 + 10 * i).
export const ACHIEVEMENT_PAGE_ROWS = 7;
const FIRST_SLOT = 500;
const SLOT_STRIDE = 10;
// A slot's lock mark, name, mini icon and status below its own id.
const SLOT_LOCK = 1;
const SLOT_NAME = 2;
const SLOT_ICON = 3;
const SLOT_STATUS = 4;
// The category the page opens on (0xe2a930), and the summary's
// (0xe26da0: button 136), which lists the completed achievements.
export const ACHIEVEMENT_CATEGORY_FIRST = 0;
export const ACHIEVEMENT_CATEGORY_SUMMARY = 5;
// The column's buttons, top to bottom, and the category each chooses.
const CATEGORY_BUTTONS = [
	[ "140/131", 0 ],
	[ "140/132", 1 ],
	[ "140/133", 2 ],
	[ "140/134", 3 ],
	[ "140/135", 4 ],
	[ "140/136", ACHIEVEMENT_CATEGORY_SUMMARY ]
] as const;
// The mini icons by category byte, and their greyed face.
const MINI_ICONS = [ "all", "quest", "unique", "match", "event" ] as const;
const MINI_ICON_STEM = "interface/title/title_icon_mini_";
const MINI_ICON_GREY = "_gray";
const LOCK_STEM = "interface/ifcommon/quickparty_move_unlock.ddj";
// A name not yet completed: the later client's 0x88888888 face.
const DIM_SHADE = 0x88 / 0xff;
const DIM: Color = [ DIM_SHADE, DIM_SHADE, DIM_SHADE, DIM_SHADE ];
// The page's controls (title_main.2dt keys).
const CATEGORY_COLUMN = "140";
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
achievement's id, the chosen category and the first visible row.
================
*/
export interface AchievementPageInput {
	readonly feed: AchievementWindowFeed | null;
	readonly selectedId: number;
	readonly category: number;
	readonly firstRow: number;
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
achievementRowsIn

The achievements one category lists, in the table's order: its own,
or for the summary every completed one.
================
*/
export function achievementRowsIn( rows: readonly AchievementRow[], category: number ): AchievementRow[] {
	if ( category === ACHIEVEMENT_CATEGORY_SUMMARY ) return rows.filter( row => row.state === ACHIEVEMENT_COMPLETED );
	return rows.filter( row => row.category === category );
}

/*
================
achievementRowsCounted

The achievements the bar counts: the category's own, or for the
summary all of them.
================
*/
function achievementRowsCounted( rows: readonly AchievementRow[], category: number ): readonly AchievementRow[] {
	if ( category === ACHIEVEMENT_CATEGORY_SUMMARY ) return rows;
	return rows.filter( row => row.category === category );
}

/*
================
statusText

The status column: "Available" once completed, "Unavailable" when it
cannot be done, else nothing.
================
*/
function statusText( row: AchievementRow, copy: ( key: string ) => string ): string {
	if ( row.state === ACHIEVEMENT_COMPLETED ) {
		return achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_POSSIBLE", "Available" );
	}
	if ( row.state === ACHIEVEMENT_IMPOSSIBLE ) {
		return achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_IMPOSSIBLE", "Unavailable" );
	}
	return "";
}

/*
================
rewardLines

The reward block: a blank line, "Reward", and each title as the
title list words it, or "Nothing".
================
*/
function rewardLines( row: AchievementRow, copy: ( key: string ) => string ): string[] {
	const lines = [ "", achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_REWARD", "Reward" ) ];
	if ( row.rewards.length === 0 ) return [ ...lines, achievementCopy( copy, "UIIT_STT_NONE", "Nothing" ) ];
	const name = achievementCopy( copy, "UIIT_STT_TITLE_NAME2", "[Name]" );
	return [ ...lines, ...row.rewards.map( reward => reward.format.replace( "%s", name ) ) ];
}

/*
================
descriptionLines

The picked achievement's box: its bracketed name, its requirements
with their marks, why it is unavailable (when it is), and its reward.
================
*/
function descriptionLines( row: AchievementRow, copy: ( key: string ) => string ): string[] {
	const lines = [
		`<${row.name}>`,
		achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_CONDITION", "Requirements" ),
		...row.conditions.map( condition => conditionLine( row, condition, copy ) )
	];
	if ( row.state === ACHIEVEMENT_IMPOSSIBLE ) lines.push( ...UNAVAILABLE_LINES );
	return [ ...lines, ...rewardLines( row, copy ) ];
}

/*
================
drawHeader

The header strip, its caption, and the completion bar over the
counted achievements.
================
*/
function drawHeader( p: LayoutPainter, counted: readonly AchievementRow[], copy: ( key: string ) => string ) {
	p.picture( HEAD_RING );
	p.label( COMPLETE_LABEL, achievementCopy( copy, "UIIT_STT_ACHIEVE_COMPLETE", "Achievement Complete" ) );
	p.picture( RATE_TILE );
	p.picture( RATE_RING );
	const rate = completionRate( counted );
	const gauge = p.node( RATE_GAUGE ), bar = p.at( gauge );
	// Always pushed, at no width while nothing is complete: the warm art
	// (titleWindowWarmArt) reads the gauge from the empty page.
	const cut: UiRect = [ bar[0], bar[1], Math.round( bar[2] * rate / PERCENT ), bar[3] ];
	p.ops.push( { kind: "image", path: p.art( gauge.texture ), rect: cut } );
	p.label( RATE_TEXT, rateText( rate, copy ), WHITE, 1 );
}

/*
================
drawSlotMarks

A slot's lock mark (never begun) or its category's mini icon, grey
until completed.
================
*/
function drawSlotMarks( p: LayoutPainter, row: AchievementRow, slotKey: string, id: number ) {
	if ( row.state === ACHIEVEMENT_LOCKED ) {
		p.ops.push( {
			kind: "image",
			path: p.art( LOCK_STEM ),
			rect: p.at( p.node( `${slotKey}/${id + SLOT_LOCK}` ) )
		} );
		return;
	}
	const icon = MINI_ICONS[row.category] ?? MINI_ICONS[0];
	const face = row.state === ACHIEVEMENT_COMPLETED ? "" : MINI_ICON_GREY;
	p.ops.push( {
		kind: "image",
		path: p.art( MINI_ICON_STEM + icon + face + ".ddj" ),
		rect: p.at( p.node( `${slotKey}/${id + SLOT_ICON}` ) )
	} );
}

/*
================
drawSlot

One listed achievement: the slot (held when picked), its marks, its
name and its status.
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
	p.button( slotKey, ACHIEVEMENT_PAGE_ROW + slot, "", true, held );
	drawSlotMarks( p, row, slotKey, id );
	const done = row.state === ACHIEVEMENT_COMPLETED;
	p.label( `${slotKey}/${id + SLOT_NAME}`, row.name, done ? WHITE : DIM );
	p.label( `${slotKey}/${id + SLOT_STATUS}`, statusText( row, copy ), WHITE, 1 );
}

/*
================
drawDescription

The picked achievement's lines in the description box, cut at its
last whole line.
================
*/
function drawDescription( p: LayoutPainter, row: AchievementRow, copy: ( key: string ) => string ) {
	const body = p.at( p.node( DESC_BODY ) );
	const room = Math.floor( (body[3] - 2 * BODY_INSET) / LINE_PITCH );
	descriptionLines( row, copy ).slice( 0, room ).forEach( ( value, i ) => {
		const rect: UiRect = [
			body[0] + BODY_INSET,
			body[1] + BODY_INSET + i * LINE_PITCH,
			body[2] - 2 * BODY_INSET,
			LINE_PITCH
		];
		p.caption( value, rect, WHITE, 0 );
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
	const rows = input.feed?.rows ?? [];
	const listed = achievementRowsIn( rows, input.category );
	const firstRow = Math.min( input.firstRow, Math.max( 0, listed.length - ACHIEVEMENT_PAGE_ROWS ) );
	const visible = listed.slice( firstRow, firstRow + ACHIEVEMENT_PAGE_ROWS );

	p.picture( CATEGORY_COLUMN );
	for ( const [key, category] of CATEGORY_BUTTONS ) {
		p.button( key, ACHIEVEMENT_PAGE_CATEGORY + category, "", true, input.category === category );
	}
	p.picture( PAGE );
	drawHeader( p, achievementRowsCounted( rows, input.category ), copy );
	p.picture( MENU_BAR );
	p.label( NAME_HEADER, achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_NAME", "Name" ), WHITE, 1 );
	p.label( DESC_HEADER, achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_DESC", "Description" ), WHITE, 1 );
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
	if ( picked ) drawDescription( p, picked, copy );

	return {
		list: { rect: list, total: listed.length, page: ACHIEVEMENT_PAGE_ROWS },
		ids: visible.map( row => row.id )
	};
}
