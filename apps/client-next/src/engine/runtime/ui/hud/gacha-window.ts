/*
===========================================================================

gacha-window.ts - draws the Magic POP machine

CIFGhaCha (ginterface GDR_GHACHA, resinfo\ifghacha.txt, 6450F0). The authored
controls paint in native order. The reels, effect, DECO sheet, prize slots,
card slot and Play button are live (643070, 642170, 645180); the bag at the
right is the Inventory section, laid out as the main bag is (59DF10).
gacha-hud.ts keeps the machine's state and ui.ts takes the clicks. The
selection window that comes before it has its own file.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { GachaPrizeRow } from "@/engine/contracts/item-process";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { GACHA_SPIN_PAGE_RECT } from "@/engine/foundation/ui/gacha-select-layout";
import {
	GACHA_PRIZE_SLOT_FIRST,
	gachaPrizeEntry,
	gachaSheet,
	gachaSheetFrameRect
} from "@/engine/foundation/ui/gacha-window";
import {
	BAG_PAGE_SLOTS,
	bagTabRow,
	GACHA_BAG_CELL_SHIFT,
	GACHA_BAG_TABS,
	inventorySlots
} from "@/engine/foundation/ui/inventory-layout";
import { slotGlowOverlay, slotSeed } from "@/engine/foundation/ui/item-slot-effects";
import type { PanelCloseId } from "@/engine/foundation/ui/panels";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { GachaFrame } from "./gacha-hud";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";

const PANEL = "Magic Pang";
const GAME_ART = "Media/interface/game/";
const REEL_ART = "gacha_roll";
const REEL_STILL_ART = "gacha_roll_original";
const REEL_LAST_FRAME = 20;
const REEL_FRAME_STEP = 2;
const REEL_DIGITS = 4;
const EFFECT_ART = "ga_effect_";
const EFFECT_LAST_FRAME = 19;
const EFFECT_DIGITS = 2;
const SUCCESS_ART = "ga_effect_sucess";
// The roll borrows the reinforcement's prepare effect.
const PREPARE_SHEET = nativeImage( "Media/interface/alchemy/alcm_effect_prepare.ddj" );
const SLOT_TYPE = "CIFSlotWithHelp";
const DEFAULT_EQUIPMENT_SLOTS = 13;
const RIGHT_ALIGNED = 2;
// The ifspincontrol.txt children: the number, then the arrows by page step.
const SPIN_NUMBER_ID = 0;
const SPIN_ARROWS = [ { id: 1, step: -1 }, { id: 2, step: 1 } ] as const;

/*
================
GachaPaint

An authored form that also tints pictures and draws parts of them, adds
light, and has tabs and standard buttons.
================
*/
export interface GachaPaint extends AuthoredFormPaint, ItemCellPaint {
	image(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; }
	): void;
	additiveImage( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; uv: UiRect; } ): void;
	button(
		frame: UiAuthoredFrame,
		spec: { id: string; value: string; x: number; y: number; width: number; selected: boolean; }
	): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: { id: string; caption: string; r: UiRect; selected: boolean; style: { family: string; }; }
	): void;
}

/*
================
GachaView

One frame of the machine. machine is its state (gacha-hud.ts), grid the
v1.696 pool's page of prizes or null for the v1.150 twelve, and now the
simulation's time. bagPage clamps the bag's page to the pages there are,
prizeName reads a prize's name, and itemSlots is the state every item slot
shares.
================
*/
export interface GachaView {
	readonly root: AuthoredControl;
	readonly layout: AuthoredLayout;
	readonly spin: AuthoredLayout | undefined;
	readonly blocked: string;
	readonly closeId: PanelCloseId;
	readonly game: GameplayState;
	readonly machine: GachaFrame;
	readonly grid: { readonly rows: readonly GachaPrizeRow[]; readonly page: number; readonly last: number; } | null;
	readonly now: number;
	readonly bagPage: ( pages: number ) => number;
	readonly prizeName: ( symbol: string | undefined ) => string;
	readonly iconPath: ( icon: string | undefined ) => string | null;
	readonly itemSlots: HudItemSlotContext;
}

// The machine being drawn, at its place on the screen.
interface MachinePage {
	readonly frame: UiAuthoredFrame;
	readonly draw: GachaPaint;
	readonly view: GachaView;
	readonly px: number;
	readonly py: number;
}

/*
================
gachaWindowOrigin

The machine and its selection window share one place: centred until moved.
================
*/
export function gachaWindowOrigin( frame: UiAuthoredFrame, draw: GachaPaint, root: AuthoredControl ) {
	const [, , width, height] = root.rect;
	return draw.windowOrigin( frame, {
		name: PANEL,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
}

/*
================
gameArt / reelArt / effectArt

643070 names the reel and effect frames in code.
================
*/
function gameArt( name: string ) {
	return nativeImage( GAME_ART + name + ".ddj" );
}
function reelArt( frame: number ) {
	return gameArt( REEL_ART + String( frame ).padStart( REEL_DIGITS, "0" ) );
}
function effectArt( frame: number ) {
	return gameArt( EFFECT_ART + String( frame ).padStart( EFFECT_DIGITS, "0" ) );
}

/*
================
demandArt

Every frame, demanded with the window so the first spin never shows an empty
reel.
================
*/
function demandArt( { paths }: UiAuthoredFrame ) {
	for ( let i = 0; i <= REEL_LAST_FRAME; i += REEL_FRAME_STEP ) paths.push( reelArt( i ) );
	for ( let i = 1; i <= EFFECT_LAST_FRAME; i++ ) paths.push( effectArt( i ) );
	paths.push( gameArt( REEL_STILL_ART ), gameArt( SUCCESS_ART ), PREPARE_SHEET );
}

/*
================
drawReel
================
*/
function drawReel( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	const { reelFrame } = view.machine;
	const path = reelFrame === null ? gameArt( REEL_STILL_ART ) : reelArt( reelFrame );
	draw.image( frame, { r: authoredRect( node, px, py ), path } );
}

/*
================
drawEffect
================
*/
function drawEffect( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	const path = effectArt( view.machine.effectFrame );
	draw.additiveImage( frame, { r: authoredRect( node, px, py ), path, uv: [ 0, 0, 1, 1 ] } );
}

/*
================
drawDeco

One cell of the prepare or the success sheet. The sheet is only demanded
until its size is known.
================
*/
function drawDeco( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	const { deco } = view.machine;
	if ( !deco ) return;
	const path = deco.sheet === "success" ? gameArt( SUCCESS_ART ) : PREPARE_SHEET;
	const size = frame.resources.size( path );
	if ( !size ) {
		frame.paths.push( path );
		return;
	}
	const uv = gachaSheetFrameRect( gachaSheet( deco.sheet ), deco.frame, size );
	draw.additiveImage( frame, { r: authoredRect( node, px, py ), path, uv } );
}

/*
================
drawCard
================
*/
function drawCard( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	const { cardSlot, busy } = view.machine;
	const card = cardSlot >= 0 ? view.game.inventory.find( item => item.slot === cardSlot ) : undefined;
	const r = authoredRect( node, px, py );
	draw.nativeItem( frame, view.itemSlots, { id: "gacha-card", item: card, r, disabled: busy } );
}

/*
================
drawPlay
================
*/
function drawPlay( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	draw.authoredLabeledButton( frame, {
		node,
		ox: px,
		oy: py,
		id: "gacha-play",
		caption: frame.copy( node.text ),
		disabled: !view.machine.playEnabled
	} );
}

/*
================
slotPrize

The v1.696 grid's slot i shows the filtered page's row i (0xA716A2).
================
*/
function slotPrize( { grid, game }: GachaView, slot: number ) {
	if ( grid ) return grid.rows[slot - GACHA_PRIZE_SLOT_FIRST];
	const entry = gachaPrizeEntry( slot );
	return game.gacha?.prizes?.find( row => row.entry === entry );
}

/*
================
drawPrize

642550 arms the chosen prize slot's glow (CIFSlotWithHelp_SetRentGlow 54FAA0,
selected byte +0x4FE) and 641DD0 clears the others; 565850 draws it as the
summoned companion's pt_edge_effect loop.
================
*/
function drawPrize( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	const prize = slotPrize( view, node.id );
	if ( !prize ) return;
	const id = "gacha-prize:" + prize.entry, r = authoredRect( node, px, py ), icon = view.iconPath( prize.icon );
	const selected = view.machine.entry === prize.entry;
	if ( icon ) draw.image( frame, { r, path: icon } );
	draw.itemCount( frame, view.itemSlots, { item: { quantity: prize.quantity }, r } );
	if ( selected ) {
		const glow = slotGlowOverlay( r, slotSeed( id ), view.now );
		draw.image( frame, { r: glow.rect, path: glow.path, uv: glow.uv } );
	}
	frame.controls.push( {
		id,
		label: view.prizeName( prize.nameSymbol ) + " x" + prize.quantity,
		rect: r,
		kind: "button",
		disabled: view.machine.busy,
		selected
	} );
}

/*
================
resultLine

What the machine says: the win or the loss, else what to do next. A v1.696
prize's name is the item reference's own English name, not a text symbol.
================
*/
function resultLine( frame: UiAuthoredFrame, { machine, game, prizeName }: GachaView ) {
	const { result, reward, text } = machine;
	if ( result === "lose" ) return frame.copy( "UIIT_MSG_GACHA_LOSE" );
	if ( result !== "win" ) return frame.copy( text ?? "" );
	const prize = game.gacha?.prizes?.find( row => row.refObjId === reward?.refObjId );
	return frame.copy( "UIIT_MSG_GACHA_WIN" )
		.replace( "%s", () => prizeName( prize?.nameSymbol ) )
		.replace( "%d", () => String( reward?.quantity ?? 0 ) );
}

/*
================
drawLine
================
*/
function drawLine( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	draw.authoredChrome( frame, { node, ox: px, oy: py } );
	draw.authoredText( frame, { node, ox: px, oy: py, value: resultLine( frame, view ) } );
}

/*
================
drawMoney
================
*/
function drawMoney( { frame, draw, view, px, py }: MachinePage, node: AuthoredControl ) {
	const value = String( view.game.progression?.gold ?? "0" );
	draw.authoredChrome( frame, { node, ox: px, oy: py } );
	draw.authoredText( frame, { node: { ...node, hAlign: RIGHT_ALIGNED }, ox: px, oy: py, value } );
}

/*
================
drawControl

The live controls by their layout name; the client spells the money's so.
================
*/
function drawControl( page: MachinePage, node: AuthoredControl ) {
	switch ( node.name ) {
		case "GDR_GHACHA_STA_ROLLING_L":
		case "GDR_GHACHA_STA_ROLLING_R":
			return drawReel( page, node );
		case "GDR_GHACHA_STA_EFFACT":
			return drawEffect( page, node );
		case "GDR_GHACHA_DECO":
			return drawDeco( page, node );
		case "GDR_GHACHA_CARD_SLOT":
			return drawCard( page, node );
		case "GDR_GHACHA_BTN_START":
			return drawPlay( page, node );
		case "GDR_GHACHA_GRADATION":
			return drawLine( page, node );
		case "GDR_CHACHA_STA_MONEY":
			return drawMoney( page, node );
	}
	if ( node.type === SLOT_TYPE ) return drawPrize( page, node );
	page.draw.authoredChrome( page.frame, { node, ox: page.px, oy: page.py } );
}

/*
================
drawPageSpin

GDR_GHACHA_SPIN_PAGE (CIFSpinButtonCtrl 700, ifghacha.txt under
GACHA_SECOND_VER) drawn with the ifspincontrol.txt children every spin
control uses: the page number and the two arrows.
================
*/
function drawPageSpin( { frame, draw, view, px, py }: MachinePage ) {
	const { spin, grid, machine } = view;
	if ( !spin || !grid ) return;
	const child = ( id: number ) => Object.values( spin ).find( node => node.id === id )!;
	const ox = px + GACHA_SPIN_PAGE_RECT[0], oy = py + GACHA_SPIN_PAGE_RECT[1];
	draw.authoredText( frame, { node: child( SPIN_NUMBER_ID ), ox, oy, value: String( grid.page + 1 ) } );
	for ( const { id, step } of SPIN_ARROWS ) {
		const next = grid.page + step, disabled = machine.busy || next < 0 || next > grid.last;
		draw.authoredButton( frame, { node: child( id ), ox, oy, id: "gacha-page:" + next, label: "", disabled } );
	}
}

/*
================
drawBagTabs

The main bag's page tabs, above the bag's frame.
================
*/
function drawBagTabs( { frame, draw }: MachinePage, [bx, by]: readonly [number, number], pages: number, page: number ) {
	for ( const tab of bagTabRow( bx, by, GACHA_BAG_TABS, pages, page ) ) {
		draw.nativeTab( frame, {
			id: "gacha-bag-page:" + tab.page,
			caption: frame.copy( tab.page ? "UIIT_STT_INVENTORY_EXTENSION_TEB" : "UIIT_CTL_BELOINGING" ),
			r: tab.rect,
			selected: tab.page === page,
			style: { family: "com_tab" }
		} );
	}
}

/*
================
drawBag

The Inventory section's bag. 644C20: the gacha's cells sit one pixel in from
the inventory's.
================
*/
function drawBag( page: MachinePage ) {
	const { frame, draw, view, px, py } = page, { game } = view, node = view.layout.GDR_INVENTORY_FRAME;
	if ( !node ) return;
	const bx = px + node.rect[0], by = py + node.rect[1];
	const total = game.inventorySlotCount ?? 0, equipment = game.equipmentSlotCount ?? DEFAULT_EQUIPMENT_SLOTS;
	const pages = Math.max( 1, Math.ceil( (total - equipment) / BAG_PAGE_SLOTS ) );
	const left = bx + GACHA_BAG_CELL_SHIFT, top = by + GACHA_BAG_CELL_SHIFT;
	const bag = inventorySlots( left, top, total, equipment, view.bagPage( pages ) );
	drawBagTabs( page, [ bx, by ], bag.pages, bag.page );
	for ( const { slot, enabled, rect } of bag.slots ) {
		const item = game.inventory.find( row => row.slot === slot );
		if ( !enabled ) {
			draw.image( frame, { r: rect, path: view.blocked } );
			continue;
		}
		const id = "gacha-bag:" + slot;
		draw.nativeItem( frame, view.itemSlots, { id, item, r: rect, disabled: view.machine.busy } );
	}
}

/*
================
drawGachaWindow

645180 is the window's own drop handler (vtable 27), not the card slot's: a
bag item released anywhere over the window registers. Its region sits under
every other control.
================
*/
export function drawGachaWindow( frame: UiAuthoredFrame, draw: GachaPaint, view: GachaView ) {
	const { root } = view, mark = draw.beginWindow( frame ), firstControl = frame.controls.length;
	const [px, py] = gachaWindowOrigin( frame, draw, root ), page = { frame, draw, view, px, py };
	const rect: UiRect = [ px, py, root.rect[2], root.rect[3] ];
	frame.controls.splice( firstControl, 0, { id: "gacha-window", label: PANEL, kind: "region", rect } );
	demandArt( frame );
	draw.nativeFrame( frame, {
		node: root,
		px,
		py,
		caption: frame.copy( "UIIT_PAG_GACHA_TITLE" ),
		closeId: view.closeId
	} );
	for ( const node of authoredPaintOrder( view.layout ) ) drawControl( page, node );
	drawPageSpin( page );
	drawBag( page );
	draw.endWindow( frame, mark, "service:" + PANEL );
}
