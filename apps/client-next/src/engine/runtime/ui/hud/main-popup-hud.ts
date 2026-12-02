/*
===========================================================================

main-popup-hud.ts - the shared main popup chrome: drag, close, tabs

Every main-popup window (Character, Academy, Party, Inventory, Actions,
Skills) opens with the same authored chrome: the drag bar with its close
button, the tab row that selects a window, and the port-only sort button
beside the Inventory's close. The popup geometry arrives with the call;
the hud data and the active panel ride the HUD view, and the step lends
its sort-button drawing through the same view.

===========================================================================
*/
import { frameRing } from "@/engine/foundation/ui/frame-ring";
import { mainPopupGeometry, type MainPopupPage } from "@/engine/foundation/ui/main-popup";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";

/*
================
MainPopupHudDeps
================
*/
export interface MainPopupHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	hudCopy: ( key: string ) => string;
	/** Window frame skin path prefix (ui.ts's FRAME). */
	FRAME: string;
	/** Window frame skin part names (ui.ts's PARTS). */
	PARTS: readonly string[];
}

/*
================
createMainPopupHud
================
*/
export function createMainPopupHud( deps: MainPopupHudDeps ) {
	const { authoredImage, authoredButton, closeButton } = deps.draw;
	const { hudCopy, FRAME, PARTS } = deps;

	/*
	================
	draw
	================
	*/
	function draw(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		page: MainPopupPage,
		popup: ReturnType<typeof mainPopupGeometry>
	) {
		const { inventorySortButton } = view;
		const hudData = view.hudData!, panel = view.panel;
		const { blocks, quads, controls, full, white, text, resources } = drawFrame;
		const main = hudData.windows.ifmainpopup!;
		const { caption, backing, frame } = popup, [px, py] = frame;
		blocks.push( frame );
		quads.push(
			...frameRing( frame, FRAME, PARTS.map( p => resources.size( FRAME + p + ".png" ) ), full )
		);
		controls.push( {
			id: "main-popup-drag",
			label: hudCopy( caption ),
			kind: "button",
			draggable: true,
			rect: [ px + 10, py, 367, 34 ]
		} );
		closeButton(
			drawFrame,
			px + 362,
			py + 10,
			page === "Inventory" && panel !== "Inventory" ? "companion-close" : panelCloseId( page )
		);
		if ( page === "Inventory" ) inventorySortButton( px + 362, py + 10, "bag" );
		quads.push(
			...text.quads( hudCopy( caption ), [ px + 10, py + 12, 367, 12 ], full, white, {
				hAlign: 1,
				vAlign: 0
			} )
		);
		authoredImage( drawFrame, main.GDR_MAINPOPUP_LEFT_DECO_STATIC!, px, py );
		if ( backing ) authoredImage( drawFrame, backing, px, py );
		for (
			const [name, destination] of [
				[ "CHAR", "Character" ],
				[ "INV", "Inventory" ],
				[ "SKILL", "Skills" ],
				[ "ACT", "Actions" ],
				[ "PARTY", "Party" ],
				[ "QUEST", "Quests" ],
				[ "APPRENTICE", "Academy" ]
			] as const
		) authoredButton( drawFrame, main["GDR_BTN_" + name]!, px, py, "select-window:" + destination, destination );
	}
	return { draw };
}
