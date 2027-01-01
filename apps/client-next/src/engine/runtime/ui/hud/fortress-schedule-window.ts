/*
===========================================================================

fortress-schedule-window.ts - draws the fortress war schedule window

CIFFortressBusiness (ginterface GDR_FORTRESS_BUSINESS, resinfo
iffortressbusiness.txt; OnCreate 651450): the last and next war's dates and
the guilds that applied. fortress-war-hud.ts owns the open window and the
list's first row; the clicks stay with ui.ts.

===========================================================================
*/
import { type AuthoredControl, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { fortressClock, fortressDay, fortressWarFormat } from "@/engine/foundation/ui/fortress-war-apply";
import { listScrollbar } from "@/engine/foundation/ui/list-scrollbar";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

/*
================
FortressApplicant
================
*/
interface FortressApplicant {
	readonly name: string;
	readonly level: number;
	readonly side: number;
}

/*
================
FortressScheduleView

One frame of the window. schedules are the reply's dates (year, month,
weekday, day, hour, minute), the last war first; visible is how many rows
the list shows and top its first one.
================
*/
interface FortressScheduleView {
	readonly panel: string;
	readonly schedules: readonly (readonly number[])[];
	readonly applicants: readonly FortressApplicant[];
	readonly visible: number;
	readonly top: number;
}

// iffortressbusiness.txt control ids; 509 is both the next war's caption and
// the applicant list's, so those are taken by name.
const CAPTIONS = 509;
const HEADS = [ [ 550, 146 ], [ 551, 48 ], [ 552, 96 ] ] as const;
const HEAD_HEIGHT = 20;
// Drawn below, left out of the page's chrome.
const LIVE_CONTROLS = [ CAPTIONS, 520, 521, ...HEADS.map( ( [id] ) => id ), 553, 554 ];
const DATES = [ "GDR_FORTRESS_BUSINESS_PREWAR_EDIT", "GDR_FORTRESS_BUSINESS_NEXTWAR_EDIT" ] as const;
const WEEKDAYS = [ "SUN", "MON", "TUS", "WED", "THU", "FRI", "SAT" ] as const;
const DATE_KEY = "UIIT_STT_FORT_MANAGER_WAR_SCHEDULE_";
// The applicant list: rows step 23 pixels, and 654D40 creates each slot as a
// 289 x 24 gil_bar02_deselect.
const ROW_STEP = 23, SLOT_WIDTH = 289, SLOT_HEIGHT = 24;
const SLOT_IMAGE = nativeImage( "Media/interface/guild/gil_bar02_deselect.ddj" );
// iffortressbusinessslot.txt control ids.
const SLOT_NAME = 10, SLOT_LEVEL = 11, SLOT_SIDE = 12;
// CIFFortressBusinessSlot (656140) writes the level as "LV%d" (BED0C4) and
// the side as RESPECT_WAR for 0, RESPECT_ALLY for 1, nothing otherwise.
const LEVEL_PREFIX = "LV";
const SIDE_TEXT: readonly (string | undefined)[] = [ "UIIT_STT_GUILD_RESPECT_WAR", "UIIT_STT_GUILD_RESPECT_ALLY" ];

/*
================
dateText

One reply date, "Sunday, 27 Dec 2026, 18:00"; empty before the answer.
================
*/
function dateText( frame: UiAuthoredFrame, date: readonly number[] | undefined ): string {
	if ( !date?.[0] ) return "";
	const [year, month = 0, weekday = 0, day = 0, hour = 0, minute = 0] = date;
	return fortressWarFormat( frame.copy( "UIIT_PORT_FORTRESS_WAR_DATE" ), [
		frame.copy( DATE_KEY + WEEKDAYS[weekday] ),
		fortressDay( month, day, frame.copy ),
		year,
		fortressClock( hour, minute )
	] );
}

/*
================
applicantList
================
*/
function applicantList(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	{ list, px, py, view }: { list: AuthoredControl; px: number; py: number; view: FortressScheduleView; }
) {
	const nodes = Object.values( frame.hud?.windows.iffortressbusinessslot ?? {} );
	const byId = ( id: number ) => nodes.find( node => node.id === id );
	const name = byId( SLOT_NAME ), level = byId( SLOT_LEVEL ), side = byId( SLOT_SIDE );
	const { applicants, visible, top } = view, [x, y] = authoredRect( list, px, py );
	const rect = [ x, y, list.rect[2], list.rect[3] ] as const;
	const write = ( node: AuthoredControl | undefined, oy: number, value: string ) => {
		if ( node ) draw.authoredText( frame, { node, ox: x, oy, value } );
	};
	frame.controls.push( {
		id: "fortress-schedule-list",
		label: frame.copy( "UIIT_STT_FORT_MANAGER_WAR_APPLYGUILD" ),
		kind: "region",
		rect
	} );
	listScrollbar( frame, { id: "fortress-schedule", list: rect, count: applicants.length, visible, top } );
	for ( const [index, guild] of applicants.slice( top, top + visible ).entries() ) {
		const oy = y + index * ROW_STEP, sideKey = SIDE_TEXT[guild.side];
		draw.image( frame, { r: [ x, oy, SLOT_WIDTH, SLOT_HEIGHT ], path: SLOT_IMAGE } );
		write( name, oy, guild.name );
		write( level, oy, LEVEL_PREFIX + guild.level );
		write( side, oy, sideKey ? frame.copy( sideKey ) : "" );
	}
}

/*
================
drawFortressSchedule
================
*/
export function drawFortressSchedule( frame: UiAuthoredFrame, draw: AuthoredArtPaint, view: FortressScheduleView ) {
	const layout = frame.hud?.windows.iffortressbusiness, root = frame.hud?.root.GDR_FORTRESS_BUSINESS;
	if ( !layout || !root || !frame.hud?.windows.iffortressbusinessslot ) return;
	const nodes = Object.values( layout ), [, , width, height] = root.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: view.panel,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const caption = ( node: AuthoredControl ) => {
		draw.authoredText( frame, { node, ox: px, oy: py, value: frame.copy( node.text ) } );
	};

	draw.nativeFrame( frame, {
		node: root,
		px,
		py,
		caption: frame.copy( root.text ),
		closeId: "fortress-schedule-close"
	} );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	const next = layout.GDR_FORTRESS_BUSINESS_NEXTWAR_STA, guilds = layout.GDR_FORTRESS_BUSINESS_GUILD_STA;
	const box = layout.GDR_FORTRESS_BUSINESS_BLACKSQUARE_03;
	if ( next ) caption( next );
	if ( guilds && box ) {
		// CIFStatic draws its caption whole on one line past its 142-pixel
		// rect; the room to the list box's edge is empty.
		const [left, top, , lineHeight] = guilds.rect;
		caption( { ...guilds, rect: [ left, top, box.rect[0] + box.rect[2] - left, lineHeight ] } );
	}
	for ( const [id, headWidth] of HEADS ) {
		const node = nodes.find( entry => entry.id === id );
		if ( !node ) continue;
		draw.authoredLabeledButton( frame, {
			node: { ...node, rect: [ node.rect[0], node.rect[1], headWidth, HEAD_HEIGHT ] },
			ox: px,
			oy: py,
			id: "fortress-schedule-head:" + id,
			caption: frame.copy( node.text ),
			disabled: true
		} );
	}
	for ( const [index, control] of DATES.entries() ) {
		const node = layout[control], value = dateText( frame, view.schedules[index] );
		if ( node && value ) draw.authoredText( frame, { node, ox: px, oy: py, value } );
	}
	const list = layout.GDR_FORTRESS_BUSINESS_APPLYGUILD_SLOT_SCROLLMGR;
	if ( list ) applicantList( frame, draw, { list, px, py, view } );
	draw.endWindow( frame, mark, "service:" + view.panel );
}
