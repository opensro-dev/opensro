/*
===========================================================================

mall-renewal-window.ts - the later client's Item Mall window

Port-only, not native to v1.150: the desktop mall wherever the later
client's import was published. renewal-mall-view.ts says what it shows, as a
list of shapes; this draws the list, with the silk page over it when open.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { MALL_SILK_BACKDROP, mallSilkPagePlace } from "@/engine/foundation/ui/item-mall-layout";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import {
	RENEWAL_MALL_WIDTH,
	type RenewalMallData,
	renewalMallOrigin,
	renewalNameLayout
} from "@/engine/foundation/ui/renewal-mall";
import type { RenewalMallOp } from "@/engine/foundation/ui/renewal-mall-ops";
import { renewalMallHeight } from "@/engine/foundation/ui/renewal-mall-wallet";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { drawMallSilkPage, type MallSilkPageView } from "./mall-silk-page";
import type { MallShown, MallView } from "./mall-view";
import { type RenewalMallBrowse, renewalMallPictures, renewalMallView } from "./renewal-mall-view";

const PARTS = frameParts();
// The window's close button, from its top right corner.
const CLOSE_INSET_X = 26, CLOSE_INSET_Y = 10;
// A disabled button's picture: the later art has no disable face for every
// button, so the base face is drawn dimmed.
const DISABLED_TINT: UiQuad["color"] = [ 0.5, 0.5, 0.5, 1 ];
// How far below its box a card name's second line may draw: the font's
// descenders (g, p, y) under a 13-pixel pitch. The price row starts 7
// pixels below the box.
const NAME_DESCENT = 4;
const BOLD = 2;
const WHOLE: UiRect = [ 0, 0, 1, 1 ];

type Op<Kind extends RenewalMallOp["kind"]> = Extract<RenewalMallOp, { kind: Kind; }>;

/*
================
RenewalMallPaint
================
*/
export type RenewalMallPaint = AuthoredFormPaint & {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; } ): void;
	rect(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; color: UiQuad["color"]; textureId?: string; uv?: UiRect; clip?: UiRect; }
	): void;
};

/*
================
RenewalMallWindowView

One frame of the window. caretWidth is the edit caret's while its blink
shows it, and 0 while it does not.
================
*/
export interface RenewalMallWindowView extends MallView {
	readonly renewal: RenewalMallData;
	readonly state: MallShown & RenewalMallBrowse & {
		readonly silk: Pick<MallSilkPageView, "period" | "list" | "comboOpen"> & { readonly open: boolean; };
	};
	readonly character: string;
	readonly caretWidth: number;
	readonly goodsTitle: boolean;
}

/*
================
drawName

A card's name: broken by the drawn runs' own widths into the box's two lines
(renewalNameLayout), the second cut with "..." when more remain. Never wider
than the box; the clip lets the second line's descenders finish below it.
================
*/
function drawName(
	{ quads, text }: UiAuthoredFrame,
	{ value, rect: [x, y, width, height], color, hAlign }: Op<"text">
) {
	const name = renewalNameLayout( textLines( value, width, value => text.run( value ).width ), height );
	const clip: UiRect = [ x, y, width, height + NAME_DESCENT ];
	const style = { fontIndex: 0, hAlign, vAlign: 0, overflow: "ellipsis" } as const;
	for ( const [index, line] of name.lines.entries() ) {
		quads.push( ...text.quads( line, [ x, y + index * name.pitch, width, name.pitch ], clip, color, style ) );
	}
}

/*
================
drawText

A caption: one line, aligned as asked, cut with "...".
================
*/
function drawText( frame: UiAuthoredFrame, op: Op<"text"> ) {
	if ( op.wrap ) {
		drawName( frame, op );
		return;
	}
	const { value, rect: r, color, bold, hAlign, vAlign } = op;
	const style = { fontIndex: 0, fontStyle: bold ? BOLD : 0, hAlign, vAlign, overflow: "ellipsis" } as const;
	frame.quads.push( ...frame.text.quads( value, r, r, color, style ) );
}

/*
================
drawEdit

The value is drawn at the op's textRect, inside its hit rect: the editor's
text starts there. The focused field's blinking caret stands after its text
and centred on its line, as every single-line edit draws it.
================
*/
function drawEdit( frame: UiAuthoredFrame, draw: RenewalMallPaint, op: Op<"edit">, caretWidth: number ) {
	const { id, label, rect: r, value, maxLength, textRect: box } = op;
	const textInsets = [ box[0] - r[0], box[1] - r[1], 0, 0 ] as const;
	frame.controls.push( { id, label, rect: r, kind: "text", value, maxLength, textInsets } );
	if ( frame.focus !== id || !caretWidth ) return;
	const height = frame.text.extentHeight( 0 );
	const x = Math.min( box[0] + box[2] - caretWidth, box[0] + frame.text.run( value ).width );
	const caret: UiRect = [ x, box[1] + Math.floor( (box[3] - height) / 2 ), caretWidth, height ];
	draw.rect( frame, { r: caret, color: frame.white, textureId: "", uv: WHOLE, clip: box } );
}

/*
================
drawButton
================
*/
function drawButton( frame: UiAuthoredFrame, draw: RenewalMallPaint, op: Op<"button"> ) {
	const { id, label, rect: r, texture, disabled } = op;
	if ( texture ) draw.image( frame, { r, path: texture, color: disabled ? DISABLED_TINT : frame.white } );
	frame.controls.push( { id, label, rect: r, kind: "button", disabled } );
}

/*
================
drawDoll
================
*/
function drawDoll( frame: UiAuthoredFrame, { game, state, doll }: RenewalMallWindowView, r: UiRect ) {
	if ( !game.localGid ) return;
	frame.quads.push( doll.quad( r, state.previewGid ?? game.localGid, frame.full ) );
	frame.controls.push( doll.control( r ) );
}

/*
================
drawIcon
================
*/
function drawIcon( frame: UiAuthoredFrame, draw: RenewalMallPaint, path: string | null, r: UiRect ) {
	if ( path ) draw.image( frame, { r, path } );
}

/*
================
drawOp
================
*/
function drawOp( frame: UiAuthoredFrame, draw: RenewalMallPaint, view: RenewalMallWindowView, op: RenewalMallOp ) {
	const { quads, resources, full, controls } = frame, r = op.rect;
	switch ( op.kind ) {
		case "frame": {
			const paths = PARTS.map( part => nativeImageFile( op.prefix + part ) );
			quads.push( ...frameRing( r, paths, paths.map( path => resources.size( path ) ), full ) );
			return;
		}
		case "tile":
			quads.push( ...normalTile( r, op.path, resources.size( op.path ), full ) );
			return;
		case "image":
			draw.image( frame, { r, path: op.path, uv: op.uv } );
			return;
		case "icon":
			drawIcon( frame, draw, view.itemSlots.iconPath( op.icon ), r );
			return;
		case "text":
			drawText( frame, op );
			return;
		case "button":
			drawButton( frame, draw, op );
			return;
		case "help":
			// A wallet row's hover help (foundation/ui/mall-wallet.ts).
			controls.push( { id: op.id, kind: "region", label: op.text, helpText: op.text, rect: r } );
			return;
		case "edit":
			drawEdit( frame, draw, op, view.caretWidth );
			return;
		case "doll":
			drawDoll( frame, view, r );
	}
}

/*
================
drawSilkPage

The silk list page is a window of its own over the mall: where it does not
cover the mall whole, its backdrop hides what is behind it.
================
*/
function drawSilkPage(
	frame: UiAuthoredFrame,
	draw: RenewalMallPaint,
	{ data, game, state }: RenewalMallWindowView,
	origin: readonly [number, number],
	height: number
) {
	const shop = data.windows.ifitemmallshop!, { block, sx, sy } = mallSilkPagePlace( shop, origin, height );
	if ( block ) {
		frame.blocks.push( block );
		draw.rect( frame, { r: block, color: MALL_SILK_BACKDROP } );
	}
	drawMallSilkPage( frame, draw, {
		...state.silk,
		shop,
		sx,
		sy,
		history: game.itemMallSilkHistory,
		inventoryPending: !!game.inventoryPending
	} );
}

/*
================
drawRenewalMall
================
*/
export function drawRenewalMall( frame: UiAuthoredFrame, draw: RenewalMallPaint, view: RenewalMallWindowView ) {
	const { data, game, state, mall, renewal } = view, { w, h, text } = frame, sale = game.itemMall;
	const height = renewalMallHeight( sale ), origin = renewalMallOrigin( w, h, height ), [x, y] = origin;
	frame.blocks.push( [ x, y, RENEWAL_MALL_WIDTH, height ] );
	const ops = renewalMallView( {
		data: renewal,
		browse: state,
		balance: sale,
		character: { name: view.character, level: game.progression?.level },
		origin,
		strings: data.strings,
		busy: !!game.inventoryPending,
		wearable: state.offers.map( offer => !!sale && mall.canWear( offer, sale ) ),
		searchFocused: frame.focus === "item-mall-search",
		textWidth: ( value, bold ) => text.run( value, bold ? BOLD : 0 ).width,
		goodsTitle: view.goodsTitle
	} );
	frame.paths.push( ...renewalMallPictures( ops, PARTS ) );
	for ( const op of ops ) drawOp( frame, draw, view, op );
	draw.closeButton( frame, x + RENEWAL_MALL_WIDTH - CLOSE_INSET_X, y + CLOSE_INSET_Y, "item-mall-close" );
	if ( state.silk.open ) drawSilkPage( frame, draw, view, origin, height );
}
