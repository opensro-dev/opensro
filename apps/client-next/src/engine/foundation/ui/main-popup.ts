/*
===========================================================================

main-popup.ts - shared main popup placement and authored presentation

===========================================================================
*/
import type { AuthoredControl, AuthoredLayout } from "./authored-layout";
import { authoredRect } from "./authored-layout";
import type { UiRect } from "@/engine/contracts/ui";

const MIN_X = 42; // CIFMainPopup placement 0x6a0ca9
const WIDTH = 388; // CIFMainPopup authored width
const HEIGHT = 408; // CIFMainPopup authored height
const BOTTOM_OFFSET = 478; // Port default y over the frame (native H - h - 0x60, 0x6a0ca9)
const INVENTORY_BACKING = [ 189, 68, 9, 292 ] as const; // CIFMainPopup::ShowTab 0x589960
const ACTION_BACKING = [ 40, 154, 308, 124 ] as const; // CIFMainPopup::ShowTab 0x589960
const PANES = {
	Inventory: "GDR_INVENTORY",
	Character: "GDR_PLAYERINFO",
	Skills: "GDR_SKILL",
	Actions: "GDR_ACTION",
	Party: "GDR_PARTY",
	Quests: "GDR_QUEST",
	Academy: "GDR_APPRENTICESHIP"
} as const;
const CAPTIONS = {
	Inventory: "UIIT_STT_INVENTORY",
	Character: "UIIT_STT_CHARACTER",
	Skills: "UIIT_STT_SKILL",
	Actions: "UIIT_STT_ACTION",
	Party: "UIIT_STT_PARTY",
	Quests: "UIIT_STT_QUEST",
	Academy: "UIIT_CTL_TC_TRAININGCAMP"
} as const;
const PAGES = [ "Character", "Inventory", "Skills", "Actions", "Party", "Quests", "Academy" ] as const;

/*
================
MainPopupPage
================
*/
export type MainPopupPage = keyof typeof PANES;

/*
================
mainPopupPresentation
================
*/
export function mainPopupPresentation( page: MainPopupPage, layout: AuthoredLayout, x: number, y: number ) {
	const panes = { ...PANES }, captions = { ...CAPTIONS };
	const pane = layout[panes[page]];
	if ( !pane ) throw Error( "Missing native main-popup pane " + panes[page] );
	const source = layout.GDR_MAINPOPUP_BG_TILE;
	if ( !source ) throw Error( "Missing native main-popup backing" );
	const backing: AuthoredControl | null = page === "Inventory" ?
		{ ...source, rect: [ ...INVENTORY_BACKING ] } :
		page === "Actions" ?
		{ ...source, rect: [ ...ACTION_BACKING ] } :
		null;
	return { caption: captions[page], pane: authoredRect( pane, x, y ), backing };
}

/*
================
isMainPopupPage
================
*/
export function isMainPopupPage( page: string ): page is MainPopupPage {
	return (PAGES as readonly string[]).includes( page );
}

/*
================
mainPopupFrame
================
*/
export function mainPopupFrame( width: number, height: number, position: readonly number[] | null, lift = 0 ): UiRect {
	// Port-only, not native (v1.696 interface, #5118): lift the default position for the later skin.
	const x = Math.max( MIN_X, Math.min( Math.max( MIN_X, width - WIDTH ), position?.[0] ?? width - WIDTH ) );
	const y = Math.max( 0, Math.min( Math.max( 0, height - HEIGHT ), position?.[1] ?? height - BOTTOM_OFFSET - lift ) );
	return [ x, y, WIDTH, HEIGHT ];
}

/*
================
mainPopupGeometry
================
*/
export function mainPopupGeometry(
	page: MainPopupPage,
	layout: AuthoredLayout,
	width: number,
	height: number,
	position: readonly number[] | null,
	lift = 0
) {
	// Port-only, not native (v1.696 interface, #5118): pass the skin's default-position lift.
	const frame = mainPopupFrame( width, height, position, lift );
	return { ...mainPopupPresentation( page, layout, frame[0], frame[1] ), frame };
}
