/*
===========================================================================

helper-bubble.ts - the HUD's help keys and the tooltip bubble's layout

The text a hovered HUD control's help binding shows, and the bubble every
tooltip draws in: wrapped rows, the native fill and the 8-pixel stretch
border (6791C0), placed beside its anchor inside the viewport.

===========================================================================
*/
import type { TooltipRow } from "./tooltip-rows";
import { textLines } from "./text-lines";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { WornPage } from "./inventory-layout";

// The border's outset around the text, and the gap the bubble keeps from
// the viewport's sides when it must be pushed back inside.
const BUBBLE_BORDER = 8;
const BUBBLE_WRAP_WIDTH = 200;
const BUBBLE_LINE_PITCH = 18;
const BUBBLE_SINGLE_PITCH = 14;
// The side box starts this far below the main box's top, as in the later client;
// with the border drawn inside tooltipBubble (BUBBLE_BORDER) its text sits 12 pixels down.
const SIDE_BUBBLE_DROP = 4;
// The page button's help names the page it opens; the job page's words are the
// later client's (v1.696).
const WORN_PAGE_HELP = {
	equipment: "UIIT_STT_AVATAR_VIEW_EQUIPSLOT",
	avatar: "UIIT_STT_AVATAR_VIEW_AVATARSLOT",
	job: "UIIT_STT_CONFLICT_JOB_SLOT_VIEW"
} as const;
const BUBBLE_ROOT = "Media/interface/ifcommon/";

/*
================
hudTooltipKey

CIFWnd+0x210 bindings installed by 6AC4D0, 573530, 54A5A0 and 6B4800.
================
*/
export function hudTooltipKey( id: string, opens: WornPage = "avatar", blockTab = 0 ): string | undefined {
	if ( id === "equipment-view" ) return WORN_PAGE_HELP[opens];
	if ( id === "blocking-help" ) {
		return blockTab === 0 ? "UIIT_STT_CHATING_SHUT_SAVE_SERVER_HELP" : "UIIT_STT_CHATING_SHUT_SAVE_PC_HELP";
	}
	const page = id.startsWith( "select-window:" ) ? id.slice( 14 ) : undefined;
	if ( page ) {
		return ({
			Character: "UIIT_STT_TOGGLE_CHARACTER",
			Inventory: "UIIT_STT_TOGGLE_INVENTORY",
			Skills: "UIIT_STT_TOGGLE_SKILL",
			Actions: "UIIT_STT_TOGGLE_ACTION",
			Party: "UIIT_STT_TOGGLE_PARTY",
			Quests: "UIIT_STT_TOGGLE_QUEST",
			Academy: "UIIT_CTL_TC_SHORTKEY_L",
			"Character-stats": "UIIT_STT_TOGGLE_CHARACTER"
		} as Record<string, string>)[page];
	}
	return ({
		"open-window:Party Matching": "UIIT_STT_TOGGLE_PARTYMATCH",
		"guild-dialog:donate": "UIIT_MSG_GUILD_SP_GP_TOOLTIP",
		"ability-details": "UIIT_STT_CHARACTER_ABILITY_VIEW_OFF",
		"chat-hide": "UIIT_STT_CHATING_VIEW_OFF",
		"chat-whispers": "UIIT_CTL_WHISPER_LIST",
		"chat-size": "UIIT_STT_TOGGLE_CHATING_WINDOW_SETING",
		"status-size": "UIIT_STT_TOGGLE_CHATING_WINDOW_SETING",
		"status-filter": "UIIT_PAG_CHATTING_SYS_MSG_FILTER",
		"hud-menu": "UIIT_STT_TOGGLE_MENU",
		"toggle-window:Guild": "UIIT_STT_TOGGLE_COMMUNITY",
		"toggle-window:System": "UIIT_PAG_SYSTEM",
		"item-mall": "UIIT_STT_SILKMALL_SHORT_KEY",
		"toggle-window:Map": "UIIT_STT_TOGGLE_WORLD_MAP"
	} as Record<string, string>)[id];
}

/*
================
helperBubble
================
*/
export function helperBubble(
	value: string,
	anchor: UiRect,
	viewport: UiRect,
	measure: ( s: string, strong?: boolean ) => number
) {
	return tooltipBubble( [ { value, color: 0xffffffff } ], anchor, viewport, measure );
}

/*
================
tooltipBubble

6791C0 places the bubble 8 pixels right of its anchor when it fits,
otherwise 8 pixels left of it, and keeps it 15 pixels above the bottom.
Port-only, not native (the former Experimental "Fit window labels";
owner 2026-11-21: the default, no row): on a screen narrower than the original's, the left
side can run off the screen too, so x is clamped inside the viewport,
border included. Where either native side fits, the clamp changes nothing.
================
*/
export function tooltipBubble(
	rows: readonly TooltipRow[],
	anchor: UiRect,
	viewport: UiRect,
	measure: ( s: string, strong?: boolean ) => number,
	placement?: "above"
) {
	const wrap = placement ?
		Math.max( 1, Math.min( BUBBLE_WRAP_WIDTH, viewport[2] - 2 * BUBBLE_BORDER ) ) :
		BUBBLE_WRAP_WIDTH;
	const gutter = Math.ceil( 12 / Math.max( 1, measure( " " ) ) ) + 1;
	const wrapRows = ( width: number ) =>
		rows.flatMap( row =>
			textLines(
				(row.ornament ? " ".repeat( gutter ) : "") + row.value,
				width,
				s => measure( s, row.strong ),
				true
			)
				.map( ( value, index ) => ({ ...row, value, ornament: index === 0 ? row.ornament : undefined }) )
		);
	let expanded = wrapRows( wrap );
	// Let long Macro detail text use more horizontal room before the painter
	// fits the group. Never drop rows from the inventory/skill composer.
	if ( placement && expanded.length * BUBBLE_LINE_PITCH > viewport[3] - 2 * BUBBLE_BORDER ) {
		const wider = Math.min( 2 * BUBBLE_WRAP_WIDTH, viewport[2] - 2 * BUBBLE_BORDER );
		if ( wider > wrap ) expanded = wrapRows( wider );
	}
	const lines = expanded.map( row => row.value );
	const contentWidth = Math.max( 1, ...expanded.map( row => measure( row.value, row.strong ) ) );
	const width = contentWidth,
		pitch = lines.length === 1 ? BUBBLE_SINGLE_PITCH : BUBBLE_LINE_PITCH,
		height = lines.length * pitch;
	const side = anchor[0] + anchor[2] + width + 20 <= viewport[2] ?
		anchor[0] + anchor[2] + BUBBLE_BORDER :
		anchor[0] - width - BUBBLE_BORDER;
	const desiredX = placement ? anchor[0] + (anchor[2] - width) / 2 : side;
	const x = Math.max(
		viewport[0] + BUBBLE_BORDER,
		Math.min( desiredX, viewport[0] + viewport[2] - width - BUBBLE_BORDER )
	);
	const top = viewport[1] + BUBBLE_BORDER;
	const above = anchor[1] - height - 2 * BUBBLE_BORDER;
	const below = anchor[1] + anchor[3] + 2 * BUBBLE_BORDER;
	const y = placement ?
		Math.max( top, Math.min( above >= top ? above : below, viewport[1] + viewport[3] - height - BUBBLE_BORDER ) ) :
		Math.min( anchor[1] + 8, viewport[3] - height - 15 );
	const r: UiRect = [ x, y, width, height ];
	const corner = nativeImage( BUBBLE_ROOT + "com_tooltip_corner.ddj" ),
		edge = nativeImage( BUBBLE_ROOT + "com_tooltip_edge.ddj" );
	const quads: UiQuad[] = [ {
		rect: r,
		clip: viewport,
		texture: "",
		uv: [ 0, 0, 1, 1 ],
		color: [ 26 / 255, 35 / 255, 69 / 255, 181 / 255 ]
	} ];
	/*
	================
	add
	================
	*/
	const add = (
		texture: string,
		rect: UiRect,
		uv: UiRect,
		uvTurn: 0 | 1 | 2 | 3 = 0,
		alpha = 196 / 255,
		sampling: UiQuad["sampling"] = "nearest"
	) => quads.push( { rect, texture, uv, uvTurn, sampling, clip: viewport, color: [ 1, 1, 1, alpha ] } );
	// 6791C0 overrides constructor alpha 128 with 196 in BOTH display branches.
	// 679190 -> 6FB700 -> 6FB030 consumes that live CTextBoard alpha. It
	// modulates only the stretch border: fill (181), text and child ornaments
	// are independent. 6FB0D6..6FB10D selects POINT for MINFILTER/MAGFILTER;
	// the restore is local to that draw in native, so each border quad keeps
	// its own sampling. 8px outset, corner UV variant 0, edge UV variant 1.
	add( corner, [ x - 8, y - 8, 8, 8 ], [ 0, 0, 1, 1 ] );
	add( corner, [ x + width, y - 8, 8, 8 ], [ 1, 0, -1, 1 ] );
	add( corner, [ x + width, y + height, 8, 8 ], [ 1, 1, -1, -1 ] );
	add( corner, [ x - 8, y + height, 8, 8 ], [ 0, 1, 1, -1 ] );
	add( edge, [ x - 8, y, 8, height ], [ 0, 0, 1, 1 ] );
	add( edge, [ x, y - 8, width, 8 ], [ 0, 0, 1, 1 ], 1 );
	add( edge, [ x + width, y, 8, height ], [ 1, 1, -1, -1 ] );
	add( edge, [ x, y + height, width, 8 ], [ 0, 0, 1, 1 ], 3 );
	const paths = [ corner, edge ];
	for ( const [index, row] of expanded.entries() ) {
		if ( !row.ornament ) continue;
		const texture = nativeImage( BUBBLE_ROOT + (row.ornament === "item" ? "com_itemsign.ddj" : "com_diamond.ddj") );
		paths.push( texture );
		add( texture, [ x, y + index * pitch, 12, 12 ], [ 0, 0, 1, 1 ], 0, 1, "linear" );
	}
	return {
		paths,
		quads,
		lines: lines.map( ( value, i ) => ({
			...expanded[i]!,
			value,
			rect: [ x, y + i * pitch, width, pitch ] as UiRect
		}) )
	};
}

/*
================
sideBubble

Port-only, not native (the Experimental set tooltip): a second box standing
beside an item's own, as the later client draws a set's pieces and tiers. It
sits to the right of the main box with their borders touching, a few pixels
lower than its top, and goes to the left when the right side has no room.
The main box is the first quad tooltipBubble returned (its fill).
================
*/
export function sideBubble(
	rows: readonly TooltipRow[],
	main: UiRect,
	viewport: UiRect,
	measure: ( s: string, strong?: boolean ) => number
) {
	const y = main[1] + SIDE_BUBBLE_DROP;
	// The anchor is wider by one border so the two boxes' borders meet, not overlap.
	const right = tooltipBubble( rows, [ main[0], y, main[2] + BUBBLE_BORDER, main[3] ], viewport, measure );
	if ( right.quads[0]!.rect[0] > main[0] ) return right;
	// No room on the right: an anchor spanning the viewport makes tooltipBubble place it to the left of
	// the anchor's x, which sits one border left of the main box.
	return tooltipBubble( rows, [ main[0] - BUBBLE_BORDER, y, viewport[2], main[3] ], viewport, measure );
}
