/*
===========================================================================

frame.ts - one title frame's output and the draw calls every screen shares

A title frame is what one render produces (quads, controls, the image
demand and the plain labels) together with the measures every screen lays
out by: the native art's 1600 x 1200 canvas scaled to the window, and the
rows of the top and bottom bars. The draw calls here take the frame they
draw into; every screen module draws through them.

===========================================================================
*/
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import { buttonTextColor } from "@/engine/foundation/ui/button-state";
import type { FontAtlas } from "@/engine/foundation/rendering/ui-glyphs";
import { titleText } from "@/engine/foundation/rendering/ui-glyphs";
import type { TitleData, TitleLater, TitleNode, TitleView } from "../internal/title-contract";

// The native title art's authored canvas: 0x727720 scales the authored
// art by width/1600 and height/1200.
export const TITLE_ART_WIDTH = 1600;
const TITLE_ART_HEIGHT = 1200;
// The authored width of the title's top and bottom bars (pstitle
// GDR_STA_SCREENUP / GDR_STA_SCREENDOWN, 1600 x 172). A window showing
// fewer bar texels than this is narrow (narrower than 4:3).
export const SCREEN_BAR_WIDTH = 1600;
// The width the screens' art never shrinks below the height's scale for.
const TITLE_MIN_WIDTH = 800;
// The top bar's lower edge and the bottom bar's upper edge, in art rows.
const TOP_BAR_ROWS = 172;
const BOTTOM_BAR_ROW = 1030;
// The playfield's inset inside the bars and the window's sides.
const PLAYFIELD_INSET = 8;
// The whole of a texture.
export const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
// The layouts' colour channels run 0..255.
const COLOR_CHANNEL = 255;
// A character the font does not hold advances as '?'.
const FALLBACK_GLYPH = "63";
// The box fittingText lays a candidate out in: wide enough for any line.
const MEASURE_BOX: UiRect = [ 0, 0, 1e5, 100 ];
const WHITE: UiQuad["color"] = [ 1, 1, 1, 1 ];
const NO_STYLE: TextStyle = {};

/*
================
TitleLabel

A plain line the overlay draws outside the quads (the loading label).
================
*/
export interface TitleLabel {
	value: string;
	x: number;
	y: number;
	alpha: number;
}

/*
================
TitleFades

The title's presentation state across frames: the server list's slide,
the frame clock, the dock names' and the race labels' hover fades.
================
*/
export interface TitleFades {
	list: number;
	lastTime: number | null;
	readonly names: Map<number, number>;
	readonly race: number[];
}

/*
================
FrameSource

What a frame is built from: the snapshot, the view, the title data with
the later set merged in, the nodes of the screen drawn and the fades.
================
*/
export interface FrameSource {
	readonly state: FrontendSnapshot;
	readonly view: TitleView;
	readonly data: TitleData | null;
	readonly later: TitleLater | undefined;
	readonly nodes: Record<string, TitleNode> | undefined;
	readonly fades: TitleFades;
}

/*
================
TitleFrame
================
*/
export interface TitleFrame extends FrameSource {
	readonly quads: UiQuad[];
	readonly controls: UiControl[];
	readonly paths: string[];
	readonly labels: TitleLabel[];
	readonly w: number;
	readonly h: number;
	readonly scale: number;
	readonly artScale: number;
	readonly top: number;
	readonly bottom: number;
	readonly cx: number;
	readonly cy: number;
	readonly full: UiRect;
	readonly playfield: UiRect;
	readonly narrow: boolean;
	// Milliseconds since the previous title frame.
	readonly elapsed: number;
	// A request is in flight; the dock adds its camera's travel.
	pending: boolean;
}

/*
================
TextStyle

A text call's options; each defaults as the old positional call did.
================
*/
export interface TextStyle {
	readonly alpha?: number;
	readonly hAlign?: number;
	readonly color?: UiQuad["color"];
	readonly clip?: UiRect;
	readonly node?: TitleNode;
	readonly overflow?: "avoid-overlap" | "clip";
}

/*
================
newFrame

A frame for this render, its measures taken from the view. The frame
clock advances here, once per render.
================
*/
export function newFrame( source: FrameSource ): TitleFrame {
	const { view, fades } = source, w = view.w, h = view.h;
	const scale = h / TITLE_ART_HEIGHT,
		top = Math.round( TOP_BAR_ROWS * scale ),
		bottom = Math.round( BOTTOM_BAR_ROW * scale );
	const elapsed = fades.lastTime === null ? 0 : Math.max( 0, view.input.now - fades.lastTime );
	fades.lastTime = view.input.now;
	return {
		...source,
		quads: [],
		controls: [],
		paths: [],
		labels: [],
		w,
		h,
		scale,
		artScale: Math.min( scale, w / TITLE_MIN_WIDTH ),
		top,
		bottom,
		cy: top + Math.trunc( (bottom - top) / 2 ),
		cx: Math.trunc( w / 2 ),
		full: [ 0, 0, w, h ],
		playfield: [
			PLAYFIELD_INSET,
			top + PLAYFIELD_INSET,
			Math.max( 1, w - 2 * PLAYFIELD_INSET ),
			Math.max( 1, bottom - top - 2 * PLAYFIELD_INSET )
		],
		narrow: w / scale < SCREEN_BAR_WIDTH,
		elapsed,
		pending: view.pending
	};
}

/*
================
fade

A fade amount kept within 0..1.
================
*/
export function fade( value: number ): number {
	return Math.max( 0, Math.min( 1, value ) );
}

/*
================
fill

A black rectangle at alpha.
================
*/
export function fill( frame: TitleFrame, rect: UiRect, alpha = 1 ) {
	frame.quads.push( { rect, color: [ 0, 0, 0, alpha ], uv: FULL_UV, clip: frame.full, texture: "" } );
}

/*
================
image

One image, demanded and drawn.
================
*/
export function image( frame: TitleFrame, path: string, rect: UiRect, alpha = 1, uv: UiRect = FULL_UV ) {
	frame.paths.push( path );
	frame.quads.push( { rect, color: [ 1, 1, 1, alpha ], uv, clip: frame.full, texture: path } );
}

/*
================
picture

A node's art, at rect or at its authored place in art scale.
================
*/
export function picture( frame: TitleFrame, name: string, rect?: UiRect, alpha = 1 ) {
	const node = frame.nodes?.[name];
	if ( !node?.ddj ) return;
	const r = node.rect, s = frame.artScale;
	image( frame, node.ddj.publicPath, rect ?? [ r.x * s, r.y * s, r.width * s, r.height * s ], alpha );
}

/*
================
gauge

A node's art drawn to amount of its width, as a gauge fills.
================
*/
export function gauge( frame: TitleFrame, path: string, area: UiRect, amount: number ) {
	image( frame, path, [ area[0], area[1], area[2] * amount, area[3] ], 1, [ 0, 0, amount, 1 ] );
}

/*
================
text

A line in the title font. Nothing is drawn before the font has loaded.
================
*/
export function text( frame: TitleFrame, value: string, rect: UiRect, style: TextStyle = NO_STYLE ) {
	const data = frame.data;
	if ( !data ) return;
	const color = style.color ?? WHITE, alpha = style.alpha ?? 1;
	frame.paths.push( data.font.image );
	frame.quads.push(
		...titleText( data.font, value, rect, style.clip ?? frame.full, [
			color[0],
			color[1],
			color[2],
			color[3] * alpha
		], {
			fontIndex: style.node?.fontIndex,
			hAlign: style.hAlign ?? 0,
			vAlign: style.node?.vAlign,
			overflow: style.overflow ?? "avoid-overlap"
		} )
	);
}

/*
================
nodeTextColor

A node's authored font colour, white when it names none.
================
*/
export function nodeTextColor( node: TitleNode ): UiQuad["color"] {
	const c = node.fontColor;
	return c ? [ c.r / COLOR_CHANNEL, c.g / COLOR_CHANNEL, c.b / COLOR_CHANNEL, c.a / COLOR_CHANNEL ] : WHITE;
}

/*
================
layoutColor

A node's font colour at alpha, its own alpha ignored.
================
*/
export function layoutColor( c: NonNullable<TitleNode["fontColor"]>, alpha: number ): UiQuad["color"] {
	return [ c.r / COLOR_CHANNEL, c.g / COLOR_CHANNEL, c.b / COLOR_CHANNEL, alpha ];
}

/*
================
authoredText

A value in a node's authored font, colour and alignment.
================
*/
export function authoredText( frame: TitleFrame, node: TitleNode, value: string, rect: UiRect, alpha = 1 ) {
	text( frame, value, rect, {
		alpha,
		hAlign: node.hAlign ?? 0,
		color: buttonTextColor( nodeTextColor( node ), "enabled" ),
		node
	} );
}

/*
================
fittingText

The first value whose drawn width fits width (the last when none does):
the skill point count's port-only shortening, as the HUD's.
================
*/
export function fittingText( frame: TitleFrame, values: readonly string[], width: number, node?: TitleNode ) {
	if ( !frame.data ) return values[0]!;
	for ( const value of values ) {
		if ( drawnWidth( frame.data.font, value, node ) <= width ) return value;
	}
	return values.at( -1 )!;
}

/*
================
drawnWidth

The right edge of value laid out in node's font.
================
*/
function drawnWidth( font: FontAtlas, value: string, node?: TitleNode ) {
	const glyphs = titleText( font, value, MEASURE_BOX, MEASURE_BOX, WHITE, { fontIndex: node?.fontIndex } );
	let right = 0;
	for ( const glyph of glyphs ) right = Math.max( right, glyph.rect[0] + glyph.rect[2] );
	return right;
}

/*
================
lineWidth

The advance of value in one font face, '?' for a missing character.
================
*/
export function lineWidth( font: FontAtlas["fonts"][string], value: string ) {
	let width = 0;
	for ( const c of value ) {
		width += (font.glyphs[String( c.codePointAt( 0 ) )] ?? font.glyphs[FALLBACK_GLYPH])!.advanceX;
	}
	return width;
}

/*
================
childRect

A layout child's rectangle inside its parent's.
================
*/
export function childRect( node: TitleNode, parent: UiRect ): UiRect {
	const r = node.rect;
	return [ parent[0] + r.x, parent[1] + r.y, r.width, r.height ];
}

/*
================
local

The named node's rectangle inside parent.
================
*/
export function local( frame: TitleFrame, name: string, parent: UiRect ): UiRect {
	return childRect( frame.nodes![name]!, parent );
}
