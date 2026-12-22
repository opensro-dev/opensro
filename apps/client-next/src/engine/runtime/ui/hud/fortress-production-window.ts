/*
===========================================================================

fortress-production-window.ts - draws the smith's and trainer's window

CIFFortressMakeItemWnd (ginterface GDR_FORTRESS_MAKEITEM_WND, resinfo
iffortressmakeitemwnd.txt): OnCreate 65AD70 lays it out, SetStaff 65C370
titles it and fills its one tab, RefreshProductionState 65A280 and OnTimer
65A5E0 show the order. fortress-production-hud.ts owns the order, the list's
first row and the question boxes; the clicks and requests stay with ui.ts.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	type FortressForgeItem,
	type FortressProductionOrder,
	fortressProductionPrice,
	fortressProductionRemaining,
	fortressProductionTimeText,
	type FortressStaff
} from "@/engine/foundation/gameplay/fortress-production";
import { type AuthoredControl, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { listScrollbar } from "@/engine/foundation/ui/list-scrollbar";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

/*
================
FortressProductionPaint

The frame primitives ui.ts lends this window.
================
*/
export interface FortressProductionPaint extends AuthoredArtPaint {
	nativeTab(
		frame: UiAuthoredFrame,
		spec: { id: string; caption: string; r: UiRect; selected: boolean; style: { family: string; }; }
	): void;
}

/*
================
FortressProductionView

One frame of the window. may says the member's role lets them order, asking
that a question box is open; done is the local countdown's end and factor
the staff member's discount. visible is how many rows the list shows, top
its first one. iconPath is ui.ts's remembering icon resolver.
================
*/
interface FortressProductionView {
	readonly panel: string;
	readonly staff: FortressStaff;
	readonly items: readonly FortressForgeItem[];
	readonly visible: number;
	readonly top: number;
	readonly order: FortressProductionOrder | null;
	readonly done: boolean;
	readonly may: boolean;
	readonly asking: boolean;
	readonly clock: number;
	readonly factor: number;
	readonly iconPath: ( icon: string | undefined ) => string | undefined;
}

/*
================
WindowPlace

The window's controls by id, at its drawn origin.
================
*/
interface WindowPlace {
	readonly px: number;
	readonly py: number;
	readonly byId: ( id: number ) => AuthoredControl | undefined;
}

// iffortressmakeitemwnd.txt control ids.
const LIST = 210, ORDER_ICON = 212, ORDER_NAME = 213, COMPLETE = 214, CANCEL = 215;
const TIME_LEFT = 231, COUNT = 238, GAUGE = 240;
// The gauge's marks read 0% to 100% in quarters.
const MARKS = [ 232, 233, 234, 235, 236 ] as const, MARK_STEP = 25;
// Drawn below with live values, left out of the page's chrome.
const LIVE_CONTROLS = [ ORDER_ICON, ORDER_NAME, TIME_LEFT, ...MARKS, COUNT, GAUGE ] as const;
// iffortressmakeitemwndslot.txt control ids.
const SLOT_ROOT = 10, SLOT_ICON = 11, SLOT_NAME = 12, SLOT_MAKE = 13;
const SLOT_LIVE = [ SLOT_ICON, SLOT_NAME, SLOT_MAKE, 14, 15 ] as const;
// AddListRow (659FD0) skins each 32-pixel row with gil_bar02_deselect.
const ROW_HEIGHT = 32;
const ROW_IMAGE = nativeImage( "Media/interface/guild/gil_bar02_deselect.ddj" );
// CreateTabs (65C0F0) makes one 72x24 tab at (25,55).
const TAB: UiRect = [ 25, 55, 72, 24 ];
const TITLE = { smith: "SN_FORTRESS_SMITH_PRODUCT", trainer: "UIIT_STT_FORT_ETC_TRAINING" } as const;
const TAB_TITLE = { smith: "UIIT_STT_FORT_ETC_SIEGEWEAPON", trainer: "SN_TAB_VEHICLE" } as const;

/*
================
itemList
================
*/
function itemList(
	frame: UiAuthoredFrame,
	draw: FortressProductionPaint,
	{ px, py, byId }: WindowPlace,
	view: FortressProductionView
) {
	const list = byId( LIST ), layout = frame.hud?.windows.iffortressmakeitemwndslot;
	if ( !list || !layout ) return;
	const nodes = Object.values( layout ), slot = ( id: number ) => nodes.find( node => node.id === id );
	const icon = slot( SLOT_ICON ), name = slot( SLOT_NAME ), make = slot( SLOT_MAKE );
	const width = slot( SLOT_ROOT )?.rect[2] ?? 0, { items, visible, top } = view;
	const [x, y] = authoredRect( list, px, py ), rect = [ x, y, list.rect[2], list.rect[3] ] as const;
	frame.controls.push( {
		id: "fortress-production-list",
		label: frame.copy( TAB_TITLE[view.staff] ),
		kind: "region",
		rect
	} );
	// CIFScrollManager_OnCreate (6F3990) creates its GDR_VSCROLL (id 10).
	listScrollbar( frame, { id: "fortress-production", list: rect, count: items.length, visible, top } );
	for ( const [index, item] of items.slice( top, top + visible ).entries() ) {
		const oy = y + index * ROW_HEIGHT, label = item.name ?? String( item.refObjId );
		draw.image( frame, { r: [ x, oy, width, ROW_HEIGHT ], path: ROW_IMAGE } );
		draw.nativePage( frame, { layout, px: x, py: oy, exclude: SLOT_LIVE } );
		if ( icon ) {
			const r = authoredRect( icon, x, oy ), path = view.iconPath( item.icon );
			if ( path ) draw.image( frame, { r, path } );
			frame.controls.push( { id: "fortress-production-item:" + item.refObjId, label, kind: "region", rect: r } );
		}
		if ( name ) draw.authoredText( frame, { node: name, ox: x, oy, value: label } );
		// SetRowsMakeEnabled (659CE0): no row makes while an order exists.
		if ( make ) {
			draw.authoredLabeledButton( frame, {
				node: make,
				ox: x,
				oy,
				id: "fortress-production-make:" + item.refObjId,
				caption: frame.copy( make.text ),
				disabled: !view.may || !!view.order || view.asking
			} );
		}
	}
}

/*
================
orderGauge

65A280: the gauge is the elapsed share of count x minutes, discounted when
the guild holds the staff member's role.
================
*/
function orderGauge(
	frame: UiAuthoredFrame,
	draw: FortressProductionPaint,
	{ px, py, byId }: WindowPlace,
	{ item, count, remaining, view }: {
		item: FortressForgeItem | undefined;
		count: number;
		remaining: number;
		view: FortressProductionView;
	}
) {
	const node = byId( GAUGE );
	if ( !node || !item ) return;
	const total = fortressProductionPrice( item, count, view.factor ).seconds;
	const elapsed = Math.max( 0, Math.min( 1, (total - remaining) / total ) );
	draw.authoredImage( frame, { node, ox: px, oy: py, fraction: view.done || total <= 0 ? 1 : elapsed } );
}

/*
================
currentOrder
================
*/
function currentOrder(
	frame: UiAuthoredFrame,
	draw: FortressProductionPaint,
	place: WindowPlace,
	view: FortressProductionView
) {
	const { order, done } = view, { px, py, byId } = place;
	if ( !order ) return;
	const item = view.items.find( row => row.refObjId === order.refObjId );
	const label = item?.name ?? String( order.refObjId );
	const remaining = fortressProductionRemaining( order, view.clock );
	const write = ( id: number, value: string ) => {
		const node = byId( id );
		if ( node ) draw.authoredText( frame, { node, ox: px, oy: py, value } );
	};
	const icon = byId( ORDER_ICON );
	if ( icon ) {
		const r = authoredRect( icon, px, py ), path = view.iconPath( item?.icon );
		if ( path ) draw.image( frame, { r, path } );
		frame.controls.push( { id: "fortress-production-order", label, helpText: label, kind: "region", rect: r } );
	}
	write( ORDER_NAME, label );
	write( COUNT, String( order.count ) );
	if ( !done ) write( TIME_LEFT, fortressProductionTimeText( remaining, frame.copy ) );
	orderGauge( frame, draw, place, { item, count: order.count, remaining, view } );
	// 65A280: a running order shows cancel, a finished one complete.
	const button = byId( done ? COMPLETE : CANCEL );
	if ( !button ) return;
	draw.authoredLabeledButton( frame, {
		node: button,
		ox: px,
		oy: py,
		id: done ? "fortress-production-complete" : "fortress-production-cancel",
		caption: frame.copy( button.text ),
		disabled: !view.may || view.asking
	} );
}

/*
================
drawFortressProduction
================
*/
export function drawFortressProduction(
	frame: UiAuthoredFrame,
	draw: FortressProductionPaint,
	view: FortressProductionView
) {
	const layout = frame.hud?.windows.iffortressmakeitemwnd, root = frame.hud?.root.GDR_FORTRESS_MAKEITEM_WND;
	if ( !layout || !root || !frame.hud?.windows.iffortressmakeitemwndslot ) return;
	const nodes = Object.values( layout ), [, , width, height] = root.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: view.panel,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const place: WindowPlace = { px, py, byId: id => nodes.find( node => node.id === id ) };

	draw.nativeFrame( frame, {
		node: root,
		px,
		py,
		caption: frame.copy( TITLE[view.staff] ),
		closeId: "fortress-production-close"
	} );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	draw.nativeTab( frame, {
		id: "fortress-production-tab",
		caption: frame.copy( TAB_TITLE[view.staff] ),
		r: [ px + TAB[0], py + TAB[1], TAB[2], TAB[3] ],
		selected: true,
		style: { family: "com_tab" }
	} );
	for ( const [index, id] of MARKS.entries() ) {
		const node = place.byId( id );
		if ( node ) draw.authoredText( frame, { node, ox: px, oy: py, value: index * MARK_STEP + "%" } );
	}
	itemList( frame, draw, place, view );
	currentOrder( frame, draw, place, view );
	draw.endWindow( frame, mark, "service:" + view.panel );
}
