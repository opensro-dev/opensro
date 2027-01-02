/*
===========================================================================

main-popup-hud.ts - the shared main popup chrome: drag, close, tabs

Every main-popup window (Character, Academy, Party, Inventory, Actions,
Skills) opens with the same authored chrome: the drag bar with its close
button, the tab row that selects a window (absent under the v1.696
interface, as in the later client), and the port-only sort button
beside the Inventory's close. The popup geometry arrives with the call;
the hud data and the active panel ride the HUD view, and the step lends
its sort-button drawing through the same view.

===========================================================================
*/
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { mainPopupGeometry, isMainPopupPage, type MainPopupPage } from "@/engine/foundation/ui/main-popup";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiPanel } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";

// Popup drag bar left inset.
const DRAG_LEFT_INSET = 10;
// Popup drag bar and title width.
const DRAG_WIDTH = 367;
// Popup drag bar height.
const DRAG_HEIGHT = 34;
// Close and sort button horizontal inset.
const CLOSE_LEFT_INSET = 362;
// Close and sort button vertical inset.
const CLOSE_TOP_INSET = 10;
// Popup title vertical inset.
const TITLE_TOP_INSET = 12;
// Popup title height.
const TITLE_HEIGHT = 12;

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
	setPanel( panel: UiPanel | "" ): void;
	// Port-only, not native (v1.696 interface, #5118): the later client
	// opens these pages from the menu bar, without the side tab column
	// (org_ss/char_menu.png, acadmy_menu.png).
	tabs(): boolean;
	// Whether the quests are a page of this popup. The later quest list is
	// a window of its own, without the tabs (quest-list-window.ts).
	questPage(): boolean;
}

/*
================
createMainPopupHud
================
*/
export function createMainPopupHud( deps: MainPopupHudDeps ) {
	let rememberedMainPopup: MainPopupPage = "Character";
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
			...frameRing(
				frame,
				frameParts().map( p => nativeImage( FRAME + p + ".ddj" ) ),
				PARTS.map( p => resources.size( nativeImage( FRAME + p + ".ddj" ) ) ),
				full
			)
		);
		controls.push( {
			id: "main-popup-drag",
			label: hudCopy( caption ),
			kind: "button",
			draggable: true,
			rect: [ px + DRAG_LEFT_INSET, py, DRAG_WIDTH, DRAG_HEIGHT ]
		} );
		closeButton(
			drawFrame,
			px + CLOSE_LEFT_INSET,
			py + CLOSE_TOP_INSET,
			page === "Inventory" && panel !== "Inventory" ? "companion-close" : panelCloseId( page )
		);
		if ( page === "Inventory" ) inventorySortButton( px + CLOSE_LEFT_INSET, py + CLOSE_TOP_INSET, "bag" );
		quads.push(
			...text.quads(
				hudCopy( caption ),
				[ px + DRAG_LEFT_INSET, py + TITLE_TOP_INSET, DRAG_WIDTH, TITLE_HEIGHT ],
				full,
				white,
				{
					hAlign: 1,
					vAlign: 0
				}
			)
		);
		const tabs = deps.tabs();
		if ( tabs ) authoredImage( drawFrame, main.GDR_MAINPOPUP_LEFT_DECO_STATIC!, px, py );
		if ( backing ) authoredImage( drawFrame, backing, px, py );
		if ( !tabs ) return;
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
	/*
	================
	inPopup

	Is the panel a page of this popup, and not the quest list's own window?
	================
	*/
	function inPopup( panel: UiPanel | "" ): panel is MainPopupPage {
		return isMainPopupPage( panel ) && (panel !== "Quests" || deps.questPage());
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string, panel: UiPanel | "" ): HudActivation {
		if ( id === "hud-menu" ) deps.setPanel( inPopup( panel ) ? "" : rememberedMainPopup );
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	remember

	The page the Menu button opens next. The quest list is none: it has no
	tabs, so on a phone, without the window keys, nothing else would open.
	================
	*/
	function remember( page: MainPopupPage ) {
		if ( inPopup( page ) ) rememberedMainPopup = page;
	}
	return { draw, activate, remember };
}
