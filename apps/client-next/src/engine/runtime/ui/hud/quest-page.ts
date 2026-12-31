/*
===========================================================================

quest-page.ts - the original quest page of the main popup

The v1.150 client lists its quests on the main popup's Quests page (CIFQuest,
resinfo ifquest.txt with ifquestslot*.txt for the rows). The later client's
standalone list (quest-list.ts, #4245) replaces it, but that window's layouts
exist only in a build that imported the later client. On any other build this
page is the quest window (#7181).

This owner keeps what the page remembers: the unfolded quests, the one quest
marked on the maps, and the scroll. The quests come from the session, their
names and objectives from the quest presentation catalogue.

===========================================================================
*/
import type { QuestRecord } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { type AuthoredLayout, authoredPaintOrder, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import {
	questContentFace,
	questListRows,
	type QuestListRow,
	questProgressCounts
} from "@/engine/foundation/ui/quest-list";
import type { QuestPresentation } from "@/engine/foundation/ui/quest-presentation";
import type { AuthoredControlPaint, FittedLabelPaint, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { optionListTrack } from "./option-page";
import type { QuestListInput } from "./quest-list";

const TRACK_ID = "quest-page-track:";
const FOLD_ID = "quest-page-fold:";
// The details window's id, shared with the later list.
const CONTENT_ID = "quest-list-content:";
const SCROLL_ID = "quest-scroll";
// GDR_QUEST_SCROLLMGR is 323 tall and its divider tiles stand 27 apart
// (ifquest.txt GDR_QUEST_NORMALTILE_BG_1..11): twelve rows.
const PAGE_ROWS = 12;
const ROW_PITCH = 27;
// Where an objective's status may stand, relative to its row: right of the
// contents plate drawn into qst_detailwindo.ddj (it ends at 286) and inside the
// 340 wide row. The authored field is 37 wide, too narrow for the English "In
// Progress", which ran under the scroll bar.
const STATUS_ROOM: UiRect = [ 288, 0, 50, 28 ];
// The title bar's colour by the quest record's type byte (u09): 5C3FD3 picks
// green, red or light green for 1 to 3 and leaves the authored blue otherwise.
const TITLE_BARS = [ "blue", "green", "red", "lightgreen" ].map( color =>
	nativeImage( `Media/interface/quest/qst_colorbar_${color}.ddj` )
);
// The details button by the player's level less the quest's (5C3840): blue from
// ten levels under the player, red above the player, the authored one between.
const CONTENT_ART = {
	blue: nativeImage( "Media/interface/quest/qst_contentviewblue_button.ddj" ),
	normal: nativeImage( "Media/interface/quest/qst_contentview_button.ddj" ),
	red: nativeImage( "Media/interface/quest/qst_contentviewred_button.ddj" )
};
const FOLDED_ART = nativeImage( "Media/interface/ifcommon/com_qst_rightarrow_button.ddj" );
const UNFOLDED_ART = nativeImage( "Media/interface/ifcommon/com_qst_downarrow_button.ddj" );

/*
================
QuestPageView

What one draw needs. pane draws the main popup and returns its page's rect.
================
*/
export interface QuestPageView {
	readonly hud: HudData;
	readonly presentation: QuestPresentation | undefined;
	readonly playerLevel: number;
	readonly timers: QuestListInput["timers"];
	readonly pane: () => UiRect;
}

type PagePaint = AuthoredControlPaint & FittedLabelPaint;

type RowDraw = {
	frame: UiAuthoredFrame;
	draw: PagePaint;
	view: QuestPageView;
	x: number;
	y: number;
};

/*
================
drawObjective

One objective line of an unfolded quest. A status that fits its room in no
face is drawn in the authored field.
================
*/
function drawObjective( { frame, draw, view, x, y }: RowDraw, { objective }: QuestListRow ) {
	const slot = view.hud.windows.ifquestslotsub!, color = objective!.color;
	const status = { ...slot.GDR_QUESTSLOT_SUB_STATUS!, color }, value = frame.copy( objective!.statusKey );
	const room: UiRect = [ x + STATUS_ROOM[0], y + STATUS_ROOM[1], STATUS_ROOM[2], STATUS_ROOM[3] ];

	draw.authoredImage( frame, { node: slot.GDR_QUESTSLOT_SUB_WND!, ox: x, oy: y } );
	draw.authoredText( frame, {
		node: { ...slot.GDR_QUESTSLOT_SUB_CONTENTS!, color },
		ox: x,
		oy: y,
		value: objective!.description
	} );
	if ( draw.fittedLabel( frame, { node: status, room, values: [ value ] } ) ) return;
	draw.authoredText( frame, { node: status, ox: x, oy: y, value } );
}

/*
================
drawQuest

One quest's own row (CIFQuest_ShowQuestContent 5C3F90): the fold arrow, the
coloured title bar that marks the quest on the maps, "name (done/all)", the
time left and the details button.
================
*/
function drawQuest(
	{ frame, draw, view, x, y }: RowDraw,
	{ quest }: QuestListRow,
	{ marked, unfolded }: { marked: boolean; unfolded: boolean; }
) {
	const slot = view.hud.windows.ifquestslotmain!, bar = slot.GDR_QUESTLOST_MAIN_TITLE_BAR!;
	const meta = view.presentation?.records[quest.refId], title = meta?.title ?? "";
	const [done, total] = questProgressCounts( quest );

	draw.authoredImage( frame, { node: slot.GDR_QUESTSLOT_MAIN_WND!, ox: x, oy: y } );
	draw.authoredImage( frame, { node: bar, ox: x, oy: y, path: TITLE_BARS[quest.u09] ?? TITLE_BARS[0]! } );
	if ( marked ) draw.authoredImage( frame, { node: slot.GDR_QUESTLOST_MAIN_SELECTED_BAR!, ox: x, oy: y } );
	draw.authoredText( frame, {
		node: slot.GDR_QUESTSLOT_TITLE!,
		ox: x,
		oy: y,
		value: `${title} (${done}/${total})`
	} );
	frame.controls.push( {
		id: TRACK_ID + quest.refId,
		label: title,
		kind: "button",
		rect: authoredRect( bar, x, y ),
		selected: marked
	} );
	draw.authoredText( frame, {
		node: slot.GDR_QUESTSLOT_REMAIN_TIME!,
		ox: x,
		oy: y,
		value: view.timers.text( quest, frame.copy )
	} );
	draw.authoredButton( frame, {
		node: { ...slot.GDR_QUESTSLOT_MAIN_DROPDOWN_BTN!, texture: unfolded ? UNFOLDED_ART : FOLDED_ART },
		ox: x,
		oy: y,
		id: FOLD_ID + quest.refId,
		label: title
	} );
	const face = meta ? questContentFace( meta.level, view.playerLevel ) : "normal";
	draw.authoredButton( frame, {
		node: { ...slot.GDR_QUESTSLOT_MAIN_CONTENT_BTN!, texture: CONTENT_ART[face] },
		ox: x,
		oy: y,
		id: CONTENT_ID + quest.refId,
		label: title
	} );
}

/*
================
drawScrollbar
================
*/
function drawScrollbar( frame: UiAuthoredFrame, bounds: UiRect, first: number, last: number ) {
	const bar = chatScrollbar(
		SCROLL_ID,
		optionListTrack( bounds, 0, 0 ),
		last + PAGE_ROWS,
		PAGE_ROWS,
		last - first,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
}

/*
================
createQuestPage
================
*/
export function createQuestPage() {
	const unfolded = new Set<number>();
	let quests: readonly QuestRecord[] = [], marked = 0, first = 0, dragRest = 0, bounds: UiRect | null = null;

	/*
	================
	pageRows

	Every quest, and under an unfolded one its objectives.
	================
	*/
	function pageRows( text: Readonly<Record<string, string>> ) {
		return questListRows( quests, text ).filter( row => row.content < 0 || unfolded.has( row.quest.refId ) );
	}

	/*
	================
	maxScroll
	================
	*/
	function maxScroll() {
		return Math.max( 0, pageRows( {} ).length - PAGE_ROWS );
	}

	/*
	================
	scrollBy
	================
	*/
	function scrollBy( rows: number ) {
		first = Math.min( maxScroll(), Math.max( 0, first + rows ) );
	}

	return {
		maxScroll,
		scrollBy,
		/*
		================
		observe

		Takes the frame's quests and forgets the ones that ended. Returns
		the quest marked on the maps, 0 for none.
		================
		*/
		observe( next: readonly QuestRecord[] ): number {
			if ( next === quests ) return marked;
			quests = next;
			const held = new Set( quests.map( quest => quest.refId ) );
			for ( const refId of unfolded ) if ( !held.has( refId ) ) unfolded.delete( refId );
			if ( !held.has( marked ) ) marked = 0;
			scrollBy( 0 );
			return marked;
		},
		/*
		================
		dragScroll

		A thumb drag arrives in parts of a row; the rest is kept for the
		next event, so a slow drag still moves.
		================
		*/
		dragScroll( rows: number ) {
			dragRest += rows;
			const step = Math.trunc( dragRest );
			dragRest -= step;
			scrollBy( step );
		},
		/*
		================
		activate

		A click on a title bar marks the quest or clears its mark, one quest
		at a time (CIFQuest_SetSelectedQuest 5C11D0); one on the arrow folds
		or unfolds it.
		================
		*/
		activate( id: string ) {
			const refId = Number( id.slice( id.indexOf( ":" ) + 1 ) );
			if ( !quests.some( quest => quest.refId === refId ) ) return;
			if ( id.startsWith( TRACK_ID ) ) marked = marked === refId ? 0 : refId;
			else if ( id.startsWith( FOLD_ID ) && !unfolded.delete( refId ) ) unfolded.add( refId );
			scrollBy( 0 );
		},
		/*
		================
		bounds

		The rows' place on screen in the last draw, for the wheel.
		================
		*/
		bounds: () => bounds,
		/*
		================
		draw
		================
		*/
		draw( frame: UiAuthoredFrame, draw: PagePaint, view: QuestPageView ) {
			const page: AuthoredLayout = view.hud.windows.ifquest!, mark = draw.beginWindow( frame );
			const [ox, oy] = view.pane(), rows = pageRows( view.presentation?.text ?? {} );

			for ( const node of authoredPaintOrder( page ) ) draw.authoredChrome( frame, { node, ox, oy } );
			bounds = authoredRect( page.GDR_QUEST_SCROLLMGR!, ox, oy );
			for ( let i = 0; i < PAGE_ROWS; i++ ) {
				const at: RowDraw = { frame, draw, view, x: bounds[0], y: bounds[1] + i * ROW_PITCH };
				const row = rows[first + i];
				if ( !row ) {
					const node = view.hud.windows.ifquestslot!.GDR_QUESTSLOT_EMPTY_WND!;
					draw.authoredImage( frame, { node, ox: at.x, oy: at.y } );
					continue;
				}
				if ( row.content >= 0 ) {
					drawObjective( at, row );
					continue;
				}
				const { refId } = row.quest;
				drawQuest( at, row, { marked: marked === refId, unfolded: unfolded.has( refId ) } );
			}
			drawScrollbar( frame, bounds, first, maxScroll() );
			draw.endWindow( frame, mark, "primary" );
		}
	};
}
