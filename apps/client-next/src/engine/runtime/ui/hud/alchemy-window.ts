/*
===========================================================================

alchemy-window.ts - draws the Alchemy window

CIFAlchemyBox (ginterface GDR_ALCHEMYBOX, resinfo ifnewalchemybox.txt)
over one of its two pages: material processing (ifalchemyprocess.txt) or
reinforcement (ifnewalchemyreinforce.txt). The later client's four tabs
(v1.696, #3915) use the same pages; its other pages are alchemy-pages.ts. ui.ts
owns the bound slots and the count, and takes the clicks.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { AlchemyMode } from "@/engine/contracts/item-process";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { alchemyEffectAdditive, alchemyEffectCell, alchemyEffectTexture } from "@/engine/foundation/ui/alchemy-result";
import {
	ALCHEMY_BOX_TABS,
	type AlchemyBoxTab,
	alchemyBoxTip,
	alchemySlotCapacity
} from "@/engine/foundation/ui/alchemy-selection";
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { ALCHEMY_BODY } from "@/engine/foundation/ui/bench-slots";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import type { createIconPaths } from "@/engine/foundation/ui/icon";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { createAlchemyPages } from "./alchemy-pages";
import { drawQuestion, drawTabs, type WindowTab } from "./alchemy-parts";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";

const PANEL = "Alchemy";
const ART = "Media/interface/alchemy/";
const BOX_ART = nativeImage( ART + "alcm_window_2.ddj" );
const CLOSED_SLOT = nativeImage( ART + "alcm_slot_closed.ddj" );
const PREPARE_SHEET = nativeImage( ART + "alcm_effect_prepare.ddj" );
const TITLE_KEY = "UIIT_CTL_ALCHEMYBOX";
const CLOSE_KEY = "UIIT_CTL_LETTER_WINDOWSCLOSE";

// The ginterface root GDR_ALCHEMYBOX.
const ROOT_ID = 0x2c;
const WIDTH = 376;
const HEIGHT = 378;
// It opens left of the docked bag, over the bottom bar.
const RIGHT_OFFSET = 388 + 392;
const BOTTOM_OFFSET = 478;
// The page sits under the box's own art and tabs.
const PAGE_TOP = 150;
const TIP: UiRect = [ 18, 336, 340, 18 ];
const DISMANTLE_LEFT = 38;
const DISMANTLE_TOP = 118;
const COUNT_LENGTH = 10;
// A main item and a material: the least a start needs.
const LEAST_SLOTS = 2;
// The help line over each of the later pages.
const MARKUP_START = "<sml2>", MARKUP_END = "</sml2>", HELP_SPACING = '<p line_margin="1">';
const OWN_HELP = {
	socket: "UIIT_STT_SOCKET_SELECT_LEVEL",
	upgrade: "UIIT_STT_UPGRADE_AWAKEN_UPGRADE_DESC"
} as const;
const PROCESSING_MODES: readonly AlchemyMode[] = [ "compound", "advanced", "dissolve" ];

/*
================
AlchemyPaint

An authored window that also adds light: the reinforcement's effect sheets.
================
*/
export interface AlchemyPaint extends AuthoredControlPaint, Pick<ItemCellPaint, "nativeItem"> {
	additiveImage( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; uv: UiRect; } ): void;
}

/*
================
AlchemyView

One frame of the window. slots are the bag slots bound to the page, fusing
whether a reinforcement runs, effect the last result's sheet with its start
on clock, and now the simulation's time. itemSlots is the state every item
slot shares; quantityEdit draws the count's editor, which ui.ts keeps.
================
*/
export interface AlchemyView {
	readonly mode: AlchemyMode;
	readonly tab: AlchemyBoxTab;
	readonly slots: readonly number[];
	readonly game: GameplayState | null | undefined;
	readonly fusing: boolean;
	readonly effect: { readonly flags: number; readonly startedAt: number; } | null;
	readonly clock: number;
	readonly now: number;
	readonly confirmDismantle: boolean;
	readonly pages: ReturnType<typeof createAlchemyPages>;
	readonly iconPath: ReturnType<typeof createIconPaths>;
	readonly itemSlots: HudItemSlotContext;
	readonly quantityEdit: ( node: AuthoredControl, ox: number, oy: number, maxLength: number ) => void;
}

/*
================
AlchemyPage

What the view comes to: the window's corner, the page's layout and corner,
and the later client's tab when the shard runs its box (null otherwise).
Own is the later page open instead (alchemy-pages.ts), null for the authored.
================
*/
interface AlchemyPage {
	readonly px: number;
	readonly py: number;
	readonly top: number;
	readonly layout: AuthoredLayout;
	readonly processing: boolean;
	readonly busy: boolean;
	readonly later: typeof ALCHEMY_BOX_TABS[number] | null;
	readonly own: keyof typeof OWN_HELP | null;
}

/*
================
boxOrigin

620180 sets alcm_window_2 (376x148) as the box's own texture and 53F4B0
stretches it over the window's authored extent (ginterface GDR_ALCHEMYBOX
376x152), which keeps the parchment under the PML. The window is placed by
that extent; the tall pane is its child. The window takes the pointer over its
whole footprint, as a native CGWnd does: the slots of a window behind it (the
equipment and inventory) must not hover or pick up through it (#6206). Its
body goes under the drag bar windowOrigin just pushed.
================
*/
function boxOrigin( frame: UiAuthoredFrame, draw: AlchemyPaint, box: AuthoredLayout ): UiRect {
	const root = Object.values( frame.hud!.root ).find( node => node.id === ROOT_ID )!;
	const [, , width, height] = root.rect;
	const initial: UiRect = [
		Math.max( 0, frame.w - RIGHT_OFFSET ),
		Math.max( 0, frame.h - BOTTOM_OFFSET ),
		WIDTH,
		HEIGHT
	];
	const origin = draw.windowOrigin( frame, {
		name: PANEL,
		initial,
		options: { drag: box.GDR_ALCHEMYBOX_DRAG!.rect, nativeExtent: [ width, height ] }
	} );
	const [px, py] = origin, body: UiRect = [ px, py, WIDTH, HEIGHT ];
	draw.image( frame, { r: [ px, py, width, height ], path: BOX_ART } );
	frame.blocks.push( body );
	frame.controls.splice( frame.controls.length - 1, 0, {
		id: ALCHEMY_BODY,
		label: frame.copy( TITLE_KEY ),
		kind: "region",
		rect: body
	} );
	return origin;
}

/*
================
helpKey
================
*/
function helpKey( { own, later, processing }: AlchemyPage ): string {
	if ( own ) return OWN_HELP[own];
	if ( later ) return later.help;
	return processing ? "UIIT_STT_ALCHEMYBOX_MATERIAL_PROCESSING_TEXT" : "UIIT_STT_ALCHEMYBOX_REINFORCE_ATTR_TEXT";
}

/*
================
currentTab
================
*/
function currentTab( { own, later, processing }: AlchemyPage ): string {
	if ( own ) return own;
	if ( later ) return later.tab;
	return processing ? "compound" : "reinforce";
}

/*
================
drawHelp

The help on the parchment, which is 48 pixels tall. Port-only: its lines
stand closer than the native five pixels apart, or the third is cut.
================
*/
function drawHelp( frame: UiAuthoredFrame, r: UiRect, color: UiQuad["color"], help: string ) {
	const spaced = help.replace( MARKUP_START, MARKUP_START + HELP_SPACING ).replace( MARKUP_END, "</p>" + MARKUP_END );
	const out = frame.text.guide( guideTokens( spaced ), r, r, color, frame.resources.size );
	frame.quads.push( ...out.quads );
	frame.paths.push( ...out.paths );
}

/*
================
drawBox

The box's title, close button, page plate, help line and tabs.
================
*/
function drawBox(
	frame: UiAuthoredFrame,
	draw: AlchemyPaint,
	{ box, page, tabs }: { box: AuthoredLayout; page: AlchemyPage; tabs: readonly WindowTab[]; }
) {
	const { px, py, busy } = page;
	const plate = box[page.processing ? "GDR_ALCHEMYBOX_ELEMENT_MANUFACTURING" : "GDR_ALCHEMYBOX_REINFORCE_EQUIPMENT"]!;
	const title = frame.copy( TITLE_KEY );
	draw.authoredText( frame, { node: box.GDR_ALCHEMYBOX_TITLE!, ox: px, oy: py, value: title } );
	draw.authoredButton( frame, {
		node: box.GDR_ALCHEMYBOX_CLOSE!,
		ox: px,
		oy: py,
		id: panelCloseId( PANEL ),
		label: frame.copy( CLOSE_KEY ),
		disabled: busy
	} );
	draw.authoredImage( frame, { node: plate, ox: px, oy: py } );
	const help = box.GDR_ALCHEMYBOX_PML_TEXT!;
	drawHelp( frame, authoredRect( help, px, py ), help.color, frame.copy( helpKey( page ) ) );
	drawTabs( frame, {
		px,
		py,
		box: !!page.later,
		current: currentTab( page ),
		pages: tabs,
		disabled: busy,
		copy: frame.copy
	} );
}

/*
================
drawEffect

CIFAlchemyReinforce's effect sprite, control 50 (625600). 62AFA0 shows
alcm_effect_prepare additively (51EDB0 with 1) until the held request is
sent. The worker stamps its start on the simulation clock, so the cell is
read on that clock too.
================
*/
function drawEffect( frame: UiAuthoredFrame, draw: AlchemyPaint, view: AlchemyView, page: AlchemyPage ) {
	const { px, top } = page, node = page.layout.GDR_AB_REINFORCE_PROCESS_DECO;
	if ( page.processing || !node ) return;
	const r = authoredRect( node, px, top ), effect = view.effect, preparing = view.game?.alchemy?.preparing;
	const prepareCell = preparing === undefined ? null : alchemyEffectCell( view.now - preparing );
	if ( prepareCell ) {
		draw.additiveImage( frame, { r, path: PREPARE_SHEET, uv: prepareCell } );
		return;
	}
	const uv = effect && alchemyEffectCell( view.clock - effect.startedAt );
	if ( !effect || !uv ) return;
	const path = nativeImage( "Media/" + alchemyEffectTexture( effect.flags ) + ".ddj" );
	if ( alchemyEffectAdditive( effect.flags ) ) draw.additiveImage( frame, { r, path, uv } );
	else draw.authoredImage( frame, { node: { ...node, uv }, ox: px, oy: top, path } );
}

/*
================
drawSlots

A running fuse holds the reinforce page's slots only: material processing
stays free while its result effect plays out. A closed slot takes a drop as
the bare window does (client 62B6D0): the item alone names its place.
================
*/
function drawSlots( frame: UiAuthoredFrame, draw: AlchemyPaint, view: AlchemyView, page: AlchemyPage ) {
	// A catalyst opens the slot it lies in on the classic page too.
	const capacity = Math.max( alchemySlotCapacity( view.mode, !!page.later ), view.slots.length );
	const held = page.busy || view.fusing && !page.processing;
	const nodes = Object.values( page.layout ).filter( node => node.type === "CIFSlotWithHelp" );
	nodes.sort( ( a, b ) => a.id - b.id );
	for ( const [i, node] of nodes.entries() ) {
		const slot = view.slots[i], closed = i >= capacity, r = authoredRect( node, page.px, page.top );
		if ( closed ) draw.image( frame, { r, path: CLOSED_SLOT } );
		draw.nativeItem( frame, view.itemSlots, {
			id: slot === undefined ? "alchemy-empty:" + i : "alchemy-slot:" + slot,
			item: view.game?.inventory.find( row => row.slot === slot ),
			r,
			disabled: held
		} );
	}
}

/*
================
pageButton

A page button's control id and caption, or null while it is not shown. The
reinforce page keeps Fuse up while it runs: 62AFA0 only ignores the press.
The later box's Disjoint tab owns the all-slots button; its other tabs have
no all-process press.
================
*/
function pageButton( node: AuthoredControl, page: AlchemyPage, copy: UiAuthoredFrame["copy"] ) {
	const { name } = node, { later, busy } = page, caption = copy( node.text );
	if ( name.endsWith( "_CANCEL" ) ) return busy ? { id: "alchemy-cancel", caption } : null;
	if ( name.endsWith( "_LEFT" ) ) return { id: "alchemy-count:-1", caption };
	if ( name.endsWith( "_RIGHT" ) ) return { id: "alchemy-count:1", caption };
	if ( name.endsWith( "_PROCESS" ) && busy && page.processing ) return null;
	if ( !name.endsWith( "_ALL_PROCESS" ) ) {
		return { id: "alchemy-start", caption: later ? copy( later.start ) : caption };
	}
	if ( !later ) return { id: "alchemy-all", caption };
	if ( later.tab !== "disjoint" ) return null;
	return { id: "alchemy-disjoint-all", caption: copy( "UIIT_CTL_ALCHEMYBOX_BUTTON_DISJOINTING_ALLSLOT" ) };
}

/*
================
drawPageButtons

Every button but two needs the page's slots bound and no process running.
Disjoint-all names the bag's slots itself, so (unlike the classic all-count)
it needs none bound, and Cancel shows only while something runs.
================
*/
function drawPageButtons( frame: UiAuthoredFrame, draw: AlchemyPaint, view: AlchemyView, page: AlchemyPage ) {
	const blocked = page.busy && page.processing || view.slots.length < LEAST_SLOTS;
	for ( const node of Object.values( page.layout ) ) {
		const button = node.type === "CIFButton" ? pageButton( node, page, frame.copy ) : null;
		if ( !button ) continue;
		const free = button.id === "alchemy-cancel" || button.id === "alchemy-disjoint-all";
		draw.authoredLabeledButton( frame, { node, ox: page.px, oy: page.top, ...button, disabled: !free && blocked } );
	}
}

/*
================
drawLaterBox

The later box's tip line, and its dismantle alert: it asks before it sends,
with the notice and its two answers over the page.
================
*/
function drawLaterBox( frame: UiAuthoredFrame, view: AlchemyView, page: AlchemyPage ) {
	const { px, py } = page;
	if ( !page.own ) {
		const tip = frame.copy( alchemyBoxTip( view.tab, view.slots, view.game?.inventory ?? [] ) );
		const at: UiRect = [ px + TIP[0], py + TIP[1], TIP[2], TIP[3] ];
		frame.quads.push( ...frame.text.quads( tip, at, frame.full, frame.white ) );
	}
	if ( !view.confirmDismantle ) return;
	drawQuestion( frame, {
		x: px + DISMANTLE_LEFT,
		y: py + DISMANTLE_TOP,
		text: frame.copy( "UIIT_STT_ALCHEMYBOX_NOTICE_DISMANTLING" ),
		yes: { id: "alchemy-dismantle-ok", label: frame.copy( "UIIT_CTL_ALCHEMYBOX_BUTTON_DISMANTLING_OK" ) },
		no: { id: "alchemy-dismantle-cancel", label: frame.copy( "UIIT_CTL_ALCHEMYBOX_BUTTON_DISMANTLING_CANCEL" ) },
		disabled: page.busy
	} );
}

/*
================
drawAlchemyWindow
================
*/
export function drawAlchemyWindow( frame: UiAuthoredFrame, draw: AlchemyPaint, view: AlchemyView ) {
	const windows = frame.hud!.windows, box = windows.ifnewalchemybox!, game = view.game;
	const own = view.pages.shown( game );
	const processing = PROCESSING_MODES.includes( view.mode );
	const authored = windows[processing ? "ifalchemyprocess" : "ifnewalchemyreinforce"]!;
	const later = game?.alchemyBox === true ? ALCHEMY_BOX_TABS.find( row => row.tab === view.tab )! : null;

	const mark = draw.beginWindow( frame );
	const [px, py] = boxOrigin( frame, draw, box ), top = py + PAGE_TOP;
	const page: AlchemyPage = {
		px,
		py,
		top,
		// The later pages have no authored page of this client's.
		layout: own ? {} : authored,
		processing,
		busy: !!game?.inventoryPending,
		later,
		own
	};
	drawBox( frame, draw, { box, page, tabs: view.pages.tabs( game ) } );
	view.pages.draw( frame, {
		px,
		py: top,
		nowMs: view.now,
		inventory: game?.inventory ?? [],
		copy: frame.copy,
		paint: draw,
		itemSlots: view.itemSlots,
		iconPath: view.iconPath
	}, game );
	draw.nativePage( frame, { layout: page.layout, px, py: top } );
	drawEffect( frame, draw, view, page );
	drawSlots( frame, draw, view, page );
	drawPageButtons( frame, draw, view, page );
	const edit = page.layout.GDR_AB_MANUFACTURING_EDIT_COUNT;
	if ( edit ) view.quantityEdit( edit, px, top, COUNT_LENGTH );
	if ( later ) drawLaterBox( frame, view, page );
	draw.endWindow( frame, mark, "service:" + PANEL );
}
