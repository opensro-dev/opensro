/*
===========================================================================

npc-talk-window.ts - the window an NPC talks in

The parent frame with the NPC's name, the talk page inside it, and the rows
npc-talk.ts lays out. npc-panel.ts owns the scroll position and the open
page; npc-talk-menu.ts says what the NPC offers.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { NpcConversation } from "@/engine/foundation/gameplay/npc-dialogue";
import { npcTalkLayout } from "@/engine/foundation/ui/npc-talk";
import type { AuthoredControlPaint, HudData, UiAuthoredFrame, WindowPaint } from "../frame/frame-contract";
import type { NpcTalkMenu } from "./npc-talk-menu";

// The window's key among the admitted and the movable windows, and its title's id.
const NPC_TALK_WINDOW = "npc";
export const NPC_TALK_TITLE_ID = "npc-drag";
// The page's text box, scroll bar and arrows, which npcTalkLayout draws.
const LAID_OUT_NODES: readonly number[] = [ 6, 10, 11, 12 ];
const TALK_TEXT = { fontIndex: 0, hAlign: 0, vAlign: 0 } as const;

export type NpcTalkPaint =
	& Pick<WindowPaint, "windowOrigin">
	& Pick<AuthoredControlPaint, "beginWindow" | "endWindow" | "nativeFrame" | "nativePage" | "authoredChrome">;

/*
================
NpcTalkWindowView
================
*/
export interface NpcTalkWindowView {
	readonly hud: Pick<HudData, "root" | "windows">;
	readonly conversation: Exclude<NpcConversation, { readonly phase: "closed"; }>;
	readonly name: string;
	readonly menu: NpcTalkMenu;
	readonly copy: ( symbol: string ) => string;
	readonly top: number;
}

/*
================
NpcTalkScroll

What scrolling needs of the drawn window, in the pixels it has on screen.
================
*/
export interface NpcTalkScroll {
	readonly range: number;
	readonly travel: number;
	readonly bounds: UiRect;
}

/*
================
fittedScroll

endWindow shrinks a window the screen cannot hold; the wheel and the thumb
then work on the place and size it has there. shown is the parent frame
after that, or undefined while the window waits for its pictures.
================
*/
function fittedScroll( laid: NpcTalkScroll, frame: UiRect, shown: UiRect | undefined ): NpcTalkScroll {
	if ( !shown ) return laid;
	const scale = shown[2] / frame[2], [x, y, width, height] = laid.bounds;
	return {
		range: laid.range,
		travel: laid.travel * scale,
		bounds: [
			shown[0] + (x - frame[0]) * scale,
			shown[1] + (y - frame[1]) * scale,
			width * scale,
			height * scale
		]
	};
}

/*
================
drawNpcTalkWindow
================
*/
export function drawNpcTalkWindow(
	frame: UiAuthoredFrame,
	draw: NpcTalkPaint,
	view: NpcTalkWindowView
): NpcTalkScroll {
	const { hud, copy } = view, { text, resources, hover, pressed } = frame;
	const root = hud.root.GDR_NPCWINDOW!, layout = hud.windows.if_npctalk!;
	const child = hud.windows.if_npcwindow!.GDR_NW_NPCTALK!;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		id: NPC_TALK_TITLE_ID,
		name: "NPC conversation",
		initial: root.rect
	} );
	draw.nativeFrame( frame, { node: root, px, py, caption: view.name, closeId: "npc-close" } );
	const origin = [ px + child.rect[0], py + child.rect[1] ] as const;
	// CIF_NPCTalk inherits CIFFrame (5D4A10 -> 6F64E0); its own decorative ring
	// is separate from the parent and its tiled child.
	draw.authoredChrome( frame, { node: child, ox: px, oy: py } );
	draw.nativePage( frame, { layout, px: origin[0], py: origin[1], exclude: LAID_OUT_NODES } );
	const talk = npcTalkLayout( {
		...view.menu,
		state: view.conversation,
		layout,
		origin,
		copy,
		measure: value => text.run( value, 0 ).width,
		draw: ( value, r, clip, color ) => text.quads( value, r, clip, color, TALK_TEXT ),
		size: resources.size,
		hover,
		pressed,
		top: view.top
	} );
	frame.quads.push( ...talk.quads );
	frame.controls.push( ...talk.controls );
	frame.paths.push( ...talk.paths );
	draw.endWindow( frame, mark, NPC_TALK_WINDOW );
	return fittedScroll( talk, [ px, py, root.rect[2], root.rect[3] ], frame.blocks[mark[2]] );
}
