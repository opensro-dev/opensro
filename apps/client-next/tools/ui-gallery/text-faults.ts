/*
===========================================================================

text-faults.ts - where a painted window's text leaves its place

Reads one published UI scene, not the layouts, so it sees what a player
sees: the text after every fit, wrap and window scale. text-audit.mjs opens
every gallery entry and prints what this finds.

===========================================================================
*/
import type { UiControl, UiQuad, UiRect } from "../../src/engine/contracts/ui";
import type { FontAtlas } from "../../src/engine/foundation/rendering/ui-glyphs";
import { textRunGlyphRect } from "../../src/engine/foundation/rendering/text-run";

// Lines whose ink meets by no more than this only touch, in pixels.
const SLACK = 1;
// How near its button's or frame's edge a text may come, across and down. A
// row of a list may start its text at the row's own edge.
type Rim = readonly [number, number];
const BUTTON_RIM: Rim = [ 2, 1 ], ROW_RIM: Rim = [ 0, 1 ], NO_RIM: Rim = [ 0, 0 ], FRAME_RIM: Rim = [ 3, 1 ];
// A text this much narrower than its button is a row's, not a caption.
const ROW_SHARE = .7;
// A caption belongs to a button when this share of its width lies on it.
const CAPTION_SHARE = .5;
// Fewer glyphs than this say too little to be a line of its own.
const LEAST_GLYPHS = 2;
// The first and third corner images of a window frame (frame-ring.ts).
const FRAME_START = "left_up", FRAME_END = "right_down";
// How many quads after its first a frame's third corner may come.
const FRAME_REACH = 8;
const NO_INK: UiRect = [ Infinity, Infinity, -Infinity, -Infinity ];

export type TextFaultKind = "outside-window" | "outside-button" | "over-text";

/*
================
TextFault

One text that leaves its place, and the place or the text it runs into.
================
*/
export interface TextFault {
	readonly kind: TextFaultKind;
	readonly text: string;
	readonly rect: UiRect;
	readonly other: string;
	readonly otherRect: UiRect;
}

/*
================
Line

A painted line: its words and the edges of its ink (left, top, right, bottom).
================
*/
interface Line {
	readonly text: string;
	readonly ink: UiRect;
	readonly order: number;
}

export type GlyphReader = ( uv: UiRect ) => string;

/*
================
inkEdges

The edges of a run's visible ink, with what its clip cuts off left out.
================
*/
function inkEdges( quad: UiQuad ): UiRect {
	const [cx, cy, cw, ch] = quad.clip;
	return quad.run!.glyphs.reduce<UiRect>( ( edges, glyph ) => {
		const [x, y, w, h] = textRunGlyphRect( quad, glyph );
		const left = Math.max( x, cx ), top = Math.max( y, cy );
		const right = Math.min( x + w, cx + cw ), bottom = Math.min( y + h, cy + ch );
		if ( left >= right || top >= bottom ) return edges;
		return [
			Math.min( edges[0], left ),
			Math.min( edges[1], top ),
			Math.max( edges[2], right ),
			Math.max( edges[3], bottom )
		];
	}, NO_INK );
}

/*
================
glyphReader

The letter drawn from an atlas window, a space for one the atlas lacks.
================
*/
export function glyphReader( atlas: FontAtlas ): GlyphReader {
	const letters = new Map<string, string>();
	for ( const { glyphs } of Object.values( atlas.fonts ) ) {
		for ( const [code, glyph] of Object.entries( glyphs ) ) {
			if ( glyph.width > 0 ) letters.set( glyph.x + "," + glyph.y, String.fromCodePoint( Number( code ) ) );
		}
	}
	return ( [u, v] ) =>
		letters.get( Math.round( u * atlas.atlasWidth ) + "," + Math.round( v * atlas.atlasHeight ) ) ?? " ";
}

/*
================
Frame

A window or sub-frame ring found in the scene.
================
*/
interface Frame {
	readonly id: string;
	readonly rect: UiRect;
	readonly order: number;
}

/*
================
paintedFrames

Every frame ring of the scene: frameRing pushes its left upper corner first
and its right lower corner second after it, from one image family.
================
*/
function paintedFrames( quads: readonly UiQuad[] ): Frame[] {
	return quads.flatMap( ( quad, order ) => {
		const at = quad.texture.indexOf( FRAME_START );
		if ( at < 0 ) return [];
		const id = quad.texture.slice( 0, at );
		const last = quads.slice( order, order + FRAME_REACH ).find( part =>
			part.texture.startsWith( id + FRAME_END )
		);
		if ( !last ) return [];
		const [x, y] = quad.rect, end = edges( last.rect );
		return [ { id, rect: [ x, y, end[2], end[3] ] as UiRect, order } ];
	} );
}

/*
================
anchored
================
*/
function anchored( quad: UiQuad ): boolean {
	return !!quad.worldAnchor || quad.characterAnchor !== undefined || quad.anchorSlot !== undefined;
}

/*
================
covered

Whether something painted between two lines lies over the first one: the
box in front of a window hides the window's text.
================
*/
function covered( quads: readonly UiQuad[], line: Line, until: number ): boolean {
	const [left, top, right, bottom] = line.ink, x = (left + right) / 2, y = (top + bottom) / 2;
	return quads.slice( line.order + 1, until ).some( ( { run, rect } ) =>
		!run && x > rect[0] && x < rect[0] + rect[2] && y > rect[1] && y < rect[1] + rect[3]
	);
}

/*
================
paintedLines

Names and numbers over the world follow it, so they are no window's text.
================
*/
function paintedLines( quads: readonly UiQuad[], read: GlyphReader ): Line[] {
	const lines: Line[] = [];
	for ( const [order, quad] of quads.entries() ) {
		if ( !quad.run || quad.color[3] === 0 || quad.run.glyphs.length < LEAST_GLYPHS || anchored( quad ) ) continue;
		const ink = inkEdges( quad );
		if ( ink[0] >= ink[2] ) continue;
		lines.push( { text: quad.run.glyphs.map( glyph => read( glyph.uv ) ).join( "" ), ink, order } );
	}
	return lines;
}

/*
================
overlap

How far two sets of edges run into each other, across and down.
================
*/
function overlap( a: UiRect, b: UiRect ): readonly [number, number] {
	return [ Math.min( a[2], b[2] ) - Math.max( a[0], b[0] ), Math.min( a[3], b[3] ) - Math.max( a[1], b[1] ) ];
}

/*
================
edges
================
*/
function edges( [x, y, w, h]: UiRect ): UiRect {
	return [ x, y, x + w, y + h ];
}

/*
================
leaves

Whether ink reaches a place's rim or passes it.
================
*/
function leaves( ink: UiRect, place: UiRect, [across, down]: Rim ): boolean {
	return ink[0] < place[0] + across || ink[2] > place[2] - across || ink[1] < place[1] + down ||
		ink[3] > place[3] - down;
}

/*
================
homeFrame

The frame a line was drawn in: the last one painted before the line that
holds the line's middle.
================
*/
function homeFrame( line: Line, frames: readonly Frame[] ): Frame | undefined {
	const [left, top, right, bottom] = line.ink, x = (left + right) / 2, y = (top + bottom) / 2;
	return frames.filter( ( { rect, order } ) =>
		order < line.order && x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3]
	).at( -1 );
}

/*
================
buttonFault

The button a line sits on, when the line leaves it: the last button under
the line's middle that holds most of its width. A button that reaches out of
the line's frame belongs to a window behind it.
================
*/
function buttonFault( line: Line, buttons: readonly UiControl[], home: Frame | undefined ): TextFault | null {
	const [left, top, right, bottom] = line.ink, middle = (top + bottom) / 2;
	const under = buttons.filter( ( { rect } ) => {
		const place = edges( rect ), [across] = overlap( line.ink, place );
		if ( home && leaves( place, home.rect, NO_RIM ) ) return false;
		return middle > place[1] && middle < place[3] && across > (right - left) * CAPTION_SHARE;
	} ).at( -1 );
	if ( !under ) return null;
	const rim = right - left < under.rect[2] * ROW_SHARE ? ROW_RIM : BUTTON_RIM;
	if ( !leaves( line.ink, edges( under.rect ), rim ) ) return null;
	return { kind: "outside-button", text: line.text, rect: line.ink, other: under.id, otherRect: edges( under.rect ) };
}

/*
================
windowFault

The frame a line was drawn in, when the line leaves it.
================
*/
function windowFault( line: Line, home: Frame | undefined ): TextFault | null {
	if ( !home || !leaves( line.ink, home.rect, FRAME_RIM ) ) return null;
	return { kind: "outside-window", text: line.text, rect: line.ink, other: home.id, otherRect: home.rect };
}

/*
================
linesOver

The later lines whose ink meets a line's.
================
*/
function linesOver( quads: readonly UiQuad[], line: Line, later: readonly Line[] ): TextFault[] {
	return later.filter( other => {
		const [across, down] = overlap( line.ink, other.ink );
		return across > SLACK && down > SLACK && other.text !== line.text &&
			!covered( quads, line, other.order );
	} ).map( other => ({
		kind: "over-text",
		text: line.text,
		rect: line.ink,
		other: other.text,
		otherRect: other.ink
	}) );
}

/*
================
textFaults

Every line that leaves its button or window, and every pair of lines whose
ink meets. A line drawn twice in one place (a shadow or an outline) is one
line.
================
*/
export function textFaults(
	quads: readonly UiQuad[],
	controls: readonly UiControl[],
	read: GlyphReader
): TextFault[] {
	const lines = paintedLines( quads, read ), frames = paintedFrames( quads ), faults: TextFault[] = [];
	const buttons = controls.filter( control => control.kind === "button" );
	for ( const [index, line] of lines.entries() ) {
		const home = homeFrame( line, frames ), fault = buttonFault( line, buttons, home ) ?? windowFault( line, home );
		if ( fault ) faults.push( fault );
		faults.push( ...linesOver( quads, line, lines.slice( index + 1 ) ) );
	}
	return faults;
}
