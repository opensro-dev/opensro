/*
===========================================================================

system-window.ts - draws the Escape menu

The System window (ifsystemwnd): the main frame around the page's own ring
and tile, and one button a row. foundation/ui/system-menu.ts lays it out;
ui.ts opens it and takes the clicks.

===========================================================================
*/
import { systemMenu, type SystemMenuRow } from "@/engine/foundation/ui/system-menu";
import type { AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { AuthoredWindowPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { PanelCloseId } from "@/engine/foundation/ui/panels";

const TITLE = "UIIT_PAG_SYSTEM";

// What each row's click asks for.
const ROW_ACTIONS: Readonly<Record<SystemMenuRow, string>> = {
	option: "open-window:Option",
	experimental: "open-window:Experimental",
	guide: "open-window:Game Guide",
	restart: "system-restart",
	exit: "system-exit"
};

/*
================
drawSystemWindow

Opens centred, then wherever the player left it.
================
*/
export function drawSystemWindow(
	frame: UiAuthoredFrame,
	draw: AuthoredWindowPaint,
	view: { readonly page: AuthoredLayout; readonly closeId: PanelCloseId; }
) {
	const menu = systemMenu( view.page ), [, , width, height] = menu.frame.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: "System",
		initial: [ (frame.w - width) / 2, (frame.h - height) / 2, width, height ]
	} );
	draw.nativeFrame( frame, { node: menu.frame, px, py, caption: frame.copy( TITLE ), closeId: view.closeId } );
	draw.nativePage( frame, { layout: menu.chrome, px, py } );
	for ( const { row, node, caption } of menu.buttons ) {
		draw.authoredLabeledButton( frame, {
			node,
			ox: px,
			oy: py,
			id: ROW_ACTIONS[row],
			caption: caption ?? frame.copy( node.text )
		} );
	}
	draw.endWindow( frame, mark, "primary" );
}
