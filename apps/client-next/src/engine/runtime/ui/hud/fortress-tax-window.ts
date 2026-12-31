/*
===========================================================================

fortress-tax-window.ts - draws the fortress manager's tax window

CIFTaxManagement (ginterface GDR_TAX_MANAGEMENT, resinfo
iftaxmanagement.txt): OnCreate 664DA0 lays it out, Refresh 665470 fills it.
fortress-tax-hud.ts owns the query, the slider's draft and the confirm
boxes; the clicks and the requests stay with ui.ts.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import {
	type AuthoredControl,
	authoredRect,
	createRelaidLayout,
	type LayoutChanges
} from "@/engine/foundation/ui/authored-layout";
import { NARROW_FONT_INDEX } from "@/engine/foundation/rendering/ui-glyphs";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

/*
================
FortressTaxView

One frame of the window. context is the query's answer, null until it
comes; fortress is the queried fortress's row; min and max bound the rate.
================
*/
interface FortressTaxView {
	readonly panel: string;
	readonly context: { readonly gold: string; } | null;
	readonly fortress: { readonly nameStrId?: string; readonly taxTargets?: number; } | undefined;
	readonly rate: number;
	readonly min: number;
	readonly max: number;
	readonly commander: boolean;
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

// The rate slider's control, which ui.ts reads the dragged value from.
export const FORTRESS_TAX_RATE = "fortress-tax-rate";
// iftaxmanagement.txt control ids.
const NAME = 27, TREASURY = 67, SLIDER = 80;
// The levy frame's label and value row. v1.150 lays both out and ships the
// label's text, but no code fills either, so its window never names the period.
const PERIOD_LABEL = 62, PERIOD = 63;
const TARGETS = [ 30, 31, 32, 33, 34, 35, 36 ] as const;
// 19..21 carry help text only (style 0x80); the frames draw the captions.
const HELP = [
	[ 19, "UIIT_MSG_TP_FORT_TAX_TARGET" ],
	[ 20, "UIIT_MSG_TP_FORT_TAX_CHANGE" ],
	[ 21, "UIIT_MSG_TP_FORT_TAX_LEVY" ]
] as const;
const BUTTONS = [ [ 70, "fortress-tax-modify" ], [ 71, "fortress-tax-collect" ] ] as const;
// Drawn below with live values, left out of the page's chrome.
const LIVE_CONTROLS = [ ...HELP.map( ( [id] ) => id ), ...TARGETS, ...BUTTONS.map( ( [id] ) => id ), SLIDER ];
const BOX_SIZE = 16, BUTTON_WIDTH = 56, BUTTON_HEIGHT = 24;
// CIFButton_SetEnabledWithFaceAlpha (541640): a disabled face draws at alpha 0x80.
const DISABLED_FACE_TINT: Color = [ 1, 1, 1, 0x80 / 255 ];
// 664DA0 positions the slider's arrows at 0 and 270 and gives the thumb
// 234 px of travel between them (CIFScrollBar_SetPageStep 0xEA).
const ARROW = 20, ARROW_RIGHT = 270, TRAVEL = 234;
const THUMB_SIZE = 16, THUMB_DROP = 2;
// Port-only, not native: the English page. The layout leaves 78 pixels for a
// taxed trade and 34 for "Tax rate", so the words broke onto cramped lines.
// Each trade reads on one line in the narrow face, its tick box after it.
const TRADE_COLUMNS = [
	{ labels: [ 40, 41, 42, 43 ], labelX: 42, labelWidth: 114, boxX: 160 },
	{ labels: [ 44, 45, 46 ], labelX: 200, labelWidth: 98, boxX: 302 }
] as const;
const TRADE_TOP = 122, TRADE_STEP = 24, TRADE_LABEL_DROP = 2, TRADE_LABEL_HEIGHT = 14;
// The first tick box's number less the first trade label's.
const TRADE_BOX_FROM_LABEL = TARGETS[0] - 40;
// The three fields start in one column, their names right-aligned before it.
const RIGHT = 2;
const FIELD_NAMES = [ [ 50, 274 ], [ 60, 401 ] ] as const;
const FIELD_NAME_X = 29, FIELD_NAME_WIDTH = 61, FIELD_NAME_HEIGHT = 14;
const FIELD_PLACES = [
	[ 51, [ 99, 271, 0, 0 ] ],
	[ 52, [ 104, 274, 27, 14 ] ],
	[ 53, [ 138, 274, 20, 14 ] ],
	[ 66, [ 99, 396, 85, 20 ] ],
	[ 503, [ 101, 398, 81, 16 ] ],
	[ 67, [ 104, 401, 75, 14 ] ],
	[ 61, [ 188, 401, 34, 14 ] ]
] as const;
// The five rates under the thumb's own places: 28 in, then every quarter of its travel.
const SCALE_LABELS = [ 54, 55, 56, 57, 58 ];
const SCALE_X = 60, SCALE_STEP = TRAVEL / 4, SCALE_TOP = 333, SCALE_WIDTH = 40, SCALE_HEIGHT = 14;
const relaid = createRelaidLayout( englishPlaces() );
const ARROW_IMAGE = nativeImage( "Media/interface/ifcommon/com_qst_rightarrow_button.ddj" );
const THUMB_IMAGE = nativeImage( "Media/interface/ifcommon/com_scroll_button.ddj" );

/*
================
englishPlaces

The controls the English words move, by number.
================
*/
function englishPlaces(): LayoutChanges {
	const places = new Map<number, Partial<AuthoredControl>>( FIELD_PLACES.map( ( [id, rect] ) => [ id, { rect } ] ) );
	const trades = TRADE_COLUMNS.flatMap( ( { labels, ...column } ) =>
		labels.map( ( id, row ) => ({ id, y: TRADE_TOP + row * TRADE_STEP, ...column }) )
	);
	for ( const { id, y, labelX, labelWidth, boxX } of trades ) {
		places.set( id, {
			rect: [ labelX, y + TRADE_LABEL_DROP, labelWidth, TRADE_LABEL_HEIGHT ],
			fontIndex: NARROW_FONT_INDEX
		} );
		places.set( id + TRADE_BOX_FROM_LABEL, { rect: [ boxX, y, BOX_SIZE, BOX_SIZE ] } );
	}
	for ( const [id, y] of FIELD_NAMES ) {
		places.set( id, { rect: [ FIELD_NAME_X, y, FIELD_NAME_WIDTH, FIELD_NAME_HEIGHT ], hAlign: RIGHT } );
	}
	for ( const [i, id] of SCALE_LABELS.entries() ) {
		const middle = SCALE_X + i * SCALE_STEP;
		places.set( id, {
			rect: [ Math.round( middle - SCALE_WIDTH / 2 ), SCALE_TOP, SCALE_WIDTH, SCALE_HEIGHT ],
			hAlign: 1
		} );
	}
	return places;
}

/*
================
targetBoxes

665470 ticks box 30 + i from siegefortress column 10 bit i, then disables
it, so every box draws its disabled face.
================
*/
function targetBoxes( frame: UiAuthoredFrame, draw: AuthoredArtPaint, { px, py, byId }: WindowPlace, targets: number ) {
	for ( const [bit, id] of TARGETS.entries() ) {
		const box = byId( id );
		if ( !box ) continue;
		draw.authoredImage( frame, {
			node: { ...box, rect: [ box.rect[0], box.rect[1], BOX_SIZE, BOX_SIZE ] },
			ox: px,
			oy: py,
			path: box.texture.replace( "_off", targets & (1 << bit) ? "_on" : "_off" ),
			tint: DISABLED_FACE_TINT
		} );
	}
}

/*
================
rateSlider

The left arrow's DDJ path is misspelt in 664DA0
(com_qst_lefttarrow_button.ddj), so native draws none there.
================
*/
function rateSlider(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	{ px, py, byId }: WindowPlace,
	view: FortressTaxView
) {
	const node = byId( SLIDER );
	if ( !node ) return;
	const [left, top] = authoredRect( node, px, py ), disabled = !view.context;
	const position = view.rate - view.min, span = view.max - view.min;
	const thumb = left + ARROW + Math.trunc( position * TRAVEL / span );
	const previous: UiRect = [ left, top, ARROW, ARROW ], next: UiRect = [ left + ARROW_RIGHT, top, ARROW, ARROW ];
	draw.authoredImage( frame, { node, ox: px, oy: py } );
	draw.image( frame, { r: next, path: ARROW_IMAGE } );
	draw.image( frame, { r: [ thumb, top + THUMB_DROP, THUMB_SIZE, THUMB_SIZE ], path: THUMB_IMAGE } );
	frame.controls.push(
		{ id: "fortress-tax-prev", label: "<", kind: "button", rect: previous, disabled },
		{ id: "fortress-tax-next", label: ">", kind: "button", rect: next, disabled },
		{
			id: FORTRESS_TAX_RATE,
			label: frame.copy( "UIIT_STT_FORT_MANAGER_TAXCHANGE_RATE" ),
			kind: "range",
			rect: [ left + ARROW, top, ARROW_RIGHT - ARROW, ARROW ],
			min: 0,
			max: span,
			value: String( position ),
			valueText: view.rate + "%",
			disabled
		}
	);
}

/*
================
drawFortressTax
================
*/
export function drawFortressTax( frame: UiAuthoredFrame, draw: AuthoredArtPaint, view: FortressTaxView ) {
	const page = frame.hud?.windows.iftaxmanagement, root = frame.hud?.root.GDR_TAX_MANAGEMENT;
	if ( !page || !root ) return;
	const layout = relaid( page );
	const { context, fortress, rate, min, max } = view, nodes = Object.values( layout );
	const byId = ( id: number ) => nodes.find( node => node.id === id );
	const [, , width, height] = root.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: view.panel,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const place = { px, py, byId };
	const write = ( id: number, value: string ) => {
		const node = byId( id );
		if ( node ) draw.authoredText( frame, { node, ox: px, oy: py, value } );
	};

	draw.nativeFrame( frame, { node: root, px, py, caption: frame.copy( root.text ), closeId: "fortress-tax-close" } );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	for ( const [id, key] of HELP ) {
		const node = byId( id );
		if ( !node ) continue;
		frame.controls.push( {
			id: "fortress-tax-help:" + id,
			label: frame.copy( node.text ),
			kind: "region",
			rect: authoredRect( node, px, py ),
			helpText: frame.copy( key )
		} );
	}
	if ( context ) write( NAME, fortress?.nameStrId ? frame.copy( fortress.nameStrId ) : "" );
	targetBoxes( frame, draw, place, context ? fortress?.taxTargets ?? 0 : 0 );
	write( 52, String( rate ) );
	write( 53, "%" );
	write( 54, min + "%" );
	write( 55, min / 2 + "%" );
	write( 56, "0%" );
	write( 57, max / 2 + "%" );
	write( 58, max + "%" );
	// Port-only, not native: 665470 prints the treasury with "%d", which
	// shows only its low 32 bits; the port shows the whole amount.
	if ( context ) write( TREASURY, context.gold );
	// Port-only, not native: the period row, which 665470 leaves blank.
	write( PERIOD_LABEL, frame.copy( "UIIT_STT_FORT_MANAGER_TAXLEVY_PERIOD" ) );
	write( PERIOD, frame.copy( "UIIT_PORT_FORTRESS_TAX_PERIOD" ) );
	rateSlider( frame, draw, place, view );
	for ( const [id, control] of BUTTONS ) {
		const node = byId( id );
		if ( !node ) continue;
		draw.authoredLabeledButton( frame, {
			node: { ...node, rect: [ node.rect[0], node.rect[1], BUTTON_WIDTH, BUTTON_HEIGHT ] },
			ox: px,
			oy: py,
			id: control,
			caption: frame.copy( node.text ),
			disabled: !context || !view.commander
		} );
	}
	draw.endWindow( frame, mark, "service:" + view.panel );
}
