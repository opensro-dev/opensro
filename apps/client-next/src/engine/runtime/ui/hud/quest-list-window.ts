/*
===========================================================================

quest-list-window.ts - frames the quest list window and places its tracker

The list is the later client's CNIFQuest layout, drawn standalone at its own
placement (issue #4245): this file adds the window's surface, close button
and scrollbar around it, and finds the HUD mini tracker's place under the
minimap. The wheel and the scrollbar's thumb scroll the list here, and the
original quest page (quest-page.ts) the same way. quest-list.ts owns the quests, the tracking and the rows.

===========================================================================
*/
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { QUEST_TRACKER_WIDTH, questTrackerPlacement } from "@/engine/foundation/ui/quest-list";
import type { UiControl, UiEvent, UiRect } from "@/engine/contracts/ui";
import type { UiFrame, WindowPaint } from "../frame/frame-contract";
import { type createQuestList, QUEST_LIST_SLOTS, type QuestListInput, type QuestListPaint } from "./quest-list";

const PLACEMENT = "quest-list";
const DRAG_ID = "quest-list-drag";
const SCROLL_ID = "quest-scroll";
const INITIAL: UiRect = [ 198, 193, 624, 369 ];
// The mframe_wnd_ title strip's place, as every framed window.
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
// The scrollbar's arrow and the thumb take this from the layout's column.
const SCROLL_ARROW = 16;
const SCROLL_INSET = 48;

type QuestList = ReturnType<typeof createQuestList>;

/*
================
drawScrollbar

The layout's scrollbar (id 6) carries no art; the shared scrollbar draws
over its rect, its arrows inside it.
================
*/
function drawScrollbar( frame: UiFrame, list: QuestList, [ox, oy]: UiRect ) {
	const [x, y, width, height] = list.scrollRect( ox, oy ), max = list.maxScroll();
	const bar = chatScrollbar(
		SCROLL_ID,
		[ x, y + SCROLL_ARROW, width, Math.max( 0, height - SCROLL_INSET ) ],
		max + QUEST_LIST_SLOTS,
		QUEST_LIST_SLOTS,
		max - list.scroll(),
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
drawQuestListWindow
================
*/
export function drawQuestListWindow(
	frame: UiFrame,
	draw: WindowPaint & QuestListPaint,
	{ list, timers }: { list: QuestList; timers: QuestListInput["timers"]; }
) {
	const mark = draw.beginWindow( frame );
	const placed = frame.windowPlacement.frame( PLACEMENT, INITIAL, [ frame.w, frame.h ] );
	const [x, y, width] = placed;

	frame.blocks.push( [ ...placed ] );
	frame.controls.push( {
		id: DRAG_ID,
		label: "Move quest list",
		kind: "button",
		draggable: true,
		rect: placed
	} );
	list.drawList( frame, x, y, frame.copy, timers, draw );
	// After the list so its frame art never covers the button.
	draw.closeButton( frame, x + width - CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( "Quests" ) );
	drawScrollbar( frame, list, placed );
	draw.endWindow( frame, mark );
}

/*
================
drawQuestTracker

The HUD mini tracker (issue #4245): the tracked quests at the right edge
from y=267, under the minimap, stepping below the open windows and the
right column's members already occupying it (column, guide-icons-hud.ts).
================
*/
export function drawQuestTracker( frame: UiFrame, list: QuestList, column: readonly UiRect[] ) {
	const windows = [ ...frame.admittedWindows.values() ].flatMap( win => win.blocks );
	const [x, y] = questTrackerPlacement( {
		screenWidth: frame.w,
		screenHeight: frame.h,
		width: QUEST_TRACKER_WIDTH,
		height: list.trackerHeight( frame.copy ),
		windows: windows.concat( column )
	} );
	list.drawTracker( frame, x, y, frame.copy );
}

/*
================
QuestScroller

The quest window that takes the scroll: the later list or the original page.
bounds is its place on screen, null before the first draw.
================
*/
export interface QuestScroller {
	readonly owner: {
		scrollBy( rows: number ): void;
		dragScroll( rows: number ): void;
		maxScroll(): number;
	};
	readonly bounds: UiRect | null | undefined;
}

/*
================
scrollQuests

The wheel over the quest window, or a drag of its scrollbar's thumb.
Returns whether the event was one of the two.
================
*/
export function scrollQuests(
	event: UiEvent,
	controls: readonly UiControl[],
	{ owner, bounds }: QuestScroller
): boolean {
	if ( event.kind === "scroll" && bounds ) {
		const [x, y, width, height] = bounds;
		if ( event.x < x || event.x >= x + width || event.y < y || event.y >= y + height ) return false;
		owner.scrollBy( Math.sign( event.delta ) );
		return true;
	}
	if ( event.kind !== "drag" || event.id !== SCROLL_ID + "-thumb" ) return false;
	const up = controls.find( control => control.id === SCROLL_ID + "-up" );
	const down = controls.find( control => control.id === SCROLL_ID + "-down" );
	if ( up && down ) {
		const travel = Math.max( 1, down.rect[1] - up.rect[1] - up.rect[3] - down.rect[3] );
		owner.dragScroll( event.dy * owner.maxScroll() / travel );
	}
	return true;
}
