/*
===========================================================================

quest-info-window.ts - draws the window of newly opened quests

CIFQuestInfo (GDR_QUESTINFO) is a main frame on mframe_wnd_, captioned
UIIT_STT_QUEST_REPORT (62D1C0); 62D260 sizes it for up to three rows of
resinfo ifquestinfoslot.txt, a divider under each but the last, and the
scroll past three (6F3C30). quest-info.ts owns which quests are listed and
how far the list is scrolled.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import {
	QUEST_INFO_DIVIDER_TEXTURE,
	QUEST_INFO_WINDOW_WIDTH,
	questInfoDividers,
	type QuestInfoEntry,
	questInfoRows,
	questInfoWindowHeight
} from "@/engine/foundation/ui/quest-info";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredArtPaint, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import type { createQuestInfo } from "./quest-info";

const OWNER = "quest-info";
const DRAG_ID = "quest-info-drag";
const CLOSE_ID = "quest-info-close";
const DIVIDER = nativeImage( "Media/" + QUEST_INFO_DIVIDER_TEXTURE );

interface QuestInfoView {
	readonly hud: HudData;
	readonly info: ReturnType<typeof createQuestInfo>;
}

/*
================
drawRow

One quest's plate with its title, the NPC who gives it and its condition.
================
*/
function drawRow(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	{ slot, entry, ox, oy }: { slot: AuthoredLayout; entry: QuestInfoEntry; ox: number; oy: number; }
) {
	const plate = slot.GDR_QUESTINFO_SLOT!,
		npcLabel = slot.GDR_QUESTINFO_SLOT_NPC_STATIC!,
		conditionLabel = slot.GDR_QUESTINFO_SLOT_CONDITION_STATIC!;
	if ( plate.texture ) draw.authoredImage( frame, { node: plate, ox, oy } );
	// Port-only, not native (owner decision on #2806, on by default): the
	// native statics draw one unbounded line (CIFQuestInfoGuideSlot_Populate
	// 62E240), sized for the Korean names; the English title, NPC and
	// condition run past the plate, so the first two are cut at their control's edge.
	draw.authoredText( frame, {
		node: slot.GDR_QUESTINFO_SLOT_TITLE!,
		ox,
		oy,
		value: entry.title,
		clipToControl: "clip"
	} );
	draw.authoredText( frame, { node: npcLabel, ox, oy, value: frame.copy( npcLabel.text ) } );
	draw.authoredText( frame, {
		node: slot.GDR_QUESTINFO_SLOT_NPC!,
		ox,
		oy,
		value: entry.notify,
		clipToControl: "clip"
	} );
	draw.authoredText( frame, { node: conditionLabel, ox, oy, value: frame.copy( conditionLabel.text ) } );
	// Port-only, not native: a condition wider than its 200-pixel field
	// ("Available Once. Link (2nd betting (Mamoje))") wraps onto two lines
	// inside the field's columns, in the plate's free band below it.
	draw.authoredText( frame, {
		node: slot.GDR_QUESTINFO_SLOT_CONDITION!,
		ox,
		oy,
		value: entry.condition,
		clipToControl: true,
		label: true
	} );
}

/*
================
drawList

The shown quests and their scroll. x, y is the list's corner on screen.
================
*/
function drawList(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	{ view: { hud, info }, x, y }: { view: QuestInfoView; x: number; y: number; }
) {
	const { visible, pitch } = questInfoRows( info.entries().length ), slot = hud.windows.ifquestinfoslot!;
	const bar = info.scrollbar( x, y, frame.resources.size, frame.full, frame.hover, frame.pressed );
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
	for ( const [index, entry] of info.shownEntries( visible ).entries() ) {
		drawRow( frame, draw, { slot, entry, ox: x, oy: y + index * pitch } );
	}
}

/*
================
drawQuestInfoWindow
================
*/
export function drawQuestInfoWindow( frame: UiAuthoredFrame, draw: AuthoredArtPaint, view: QuestInfoView ) {
	const { hud, info } = view, count = info.entries().length, height = questInfoWindowHeight( count );
	const px = Math.floor( (frame.w - QUEST_INFO_WINDOW_WIDTH) / 2 ), py = Math.floor( (frame.h - height) / 2 );
	const node = hud.root.GDR_QUESTINFO!, layout = hud.windows.ifquestinfo!, mark = draw.beginWindow( frame );
	const nodeRect: UiRect = [ node.rect[0], node.rect[1], QUEST_INFO_WINDOW_WIDTH, height ];

	// The window's own surface goes first: a control stacks by its push
	// order, so a surface pushed after the frame covered its close button
	// and the window closed only on a reload.
	frame.controls.push( {
		id: DRAG_ID,
		label: "Move quest info",
		kind: "button",
		draggable: true,
		rect: [ px, py, QUEST_INFO_WINDOW_WIDTH, height ]
	} );
	draw.nativeFrame( frame, {
		node: { ...node, rect: nodeRect },
		px,
		py,
		caption: frame.copy( "UIIT_STT_QUEST_REPORT" ),
		closeId: CLOSE_ID
	} );
	draw.nativePage( frame, { layout, px, py } );
	const [listX, listY] = layout.GDR_QUESTINFO_SCROLLMGR!.rect;
	drawList( frame, draw, { view, x: px + listX, y: py + listY } );
	for ( const [dx, dy, dw, dh] of questInfoDividers( count ) ) {
		const line: UiRect = [ px + dx, py + dy, dw, dh ];
		frame.paths.push( DIVIDER );
		frame.quads.push( ...normalTile( line, DIVIDER, frame.resources.size( DIVIDER ), frame.full ) );
	}
	draw.endWindow( frame, mark, OWNER );
}
