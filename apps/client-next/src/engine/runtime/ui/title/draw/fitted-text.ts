/*
===========================================================================

fitted-text.ts - a name that keeps to its field

Port-only, not native (owner, 2026-12-12: "OpenSRO [TEST]" ran past the
login box's server field). A value that fits draws as its layout node
authors it. One too wide draws in the retail UI's narrower face when that
fits. Wider still, it scrolls in that face: it rests at its start, glides
to its end, rests, and glides back, clipped to the field, and the letters
at an edge that hides more of the name fade out there. The title screen
redraws every step, so the glide costs no extra frames.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { NARROW_FONT_INDEX, titleTextWidth } from "@/engine/foundation/rendering/ui-glyphs";
import { buttonTextColor } from "@/engine/foundation/ui/button-state";
import type { TitleNode } from "../internal/title-contract";
import { authoredText, nodeTextColor, text, type TitleFrame } from "./frame";

// The field's inner margin on each side: the name never touches its border.
const FIELD_INSET = 2;
// The glide: a rest at each end, then an eased move at this pace.
const REST_MS = 2000;
const GLIDE_PX_PER_SECOND = 18;
const MS_PER_SECOND = 1000;
// Letters this close to an edge that hides more of the name fade, from
// full at this distance to none at the edge.
const EDGE_FADE = 10;

/*
================
EdgeFades

Which edges hide part of the name at this offset.
================
*/
interface EdgeFades {
	readonly left: boolean;
	readonly right: boolean;
}

/*
================
fittedText

value in node's field: as authored, in the narrow face, or gliding.
================
*/
export function fittedText( frame: TitleFrame, node: TitleNode, value: string, rect: UiRect, alpha = 1 ) {
	const font = frame.data?.font;
	if ( !font ) return;
	const inner: UiRect = [ rect[0] + FIELD_INSET, rect[1], Math.max( 0, rect[2] - 2 * FIELD_INSET ), rect[3] ];
	if ( titleTextWidth( font, value, { fontIndex: node.fontIndex } ) <= inner[2] ) {
		return authoredText( frame, node, value, rect, alpha );
	}
	const narrow: TitleNode = { ...node, fontIndex: NARROW_FONT_INDEX };
	const width = titleTextWidth( font, value, { fontIndex: NARROW_FONT_INDEX } );
	if ( width <= inner[2] ) return authoredText( frame, narrow, value, rect, alpha );
	glideText( frame, narrow, value, inner, width, alpha );
}

/*
================
glideText

value laid out one letter per run, so each letter fades on its own.
================
*/
function glideText( frame: TitleFrame, node: TitleNode, value: string, inner: UiRect, width: number, alpha: number ) {
	const font = frame.data!.font, travel = width - inner[2], right = inner[0] + inner[2];
	const offset = Math.round( glideOffset( travel, frame.view.input.now ) );
	const fades: EdgeFades = { left: offset > 0, right: offset < travel };
	const color = buttonTextColor( nodeTextColor( node ), "enabled" );
	let x = inner[0] - offset;
	for ( const letter of value ) {
		const advance = titleTextWidth( font, letter, { fontIndex: node.fontIndex } );
		const fade = edgeFade( x + advance / 2, inner, fades );
		const box: UiRect = [ x, inner[1], Math.max( advance, right - x ), inner[3] ];
		if ( fade > 0 ) text( frame, letter, box, { alpha: alpha * fade, color, clip: inner, node, overflow: "clip" } );
		x += advance;
	}
}

/*
================
glideOffset

How far the name has moved left at now: rest, glide out, rest, glide back.
================
*/
export function glideOffset( travel: number, now: number ) {
	const glide = travel / GLIDE_PX_PER_SECOND * MS_PER_SECOND, period = 2 * (REST_MS + glide);
	const t = (now % period + period) % period;
	if ( t < REST_MS ) return 0;
	if ( t < REST_MS + glide ) return travel * ease( (t - REST_MS) / glide );
	if ( t < 2 * REST_MS + glide ) return travel;
	return travel * (1 - ease( (t - 2 * REST_MS - glide) / glide ));
}

/*
================
ease

Smoothstep: the glide starts and stops gently.
================
*/
function ease( x: number ) {
	return x * x * (3 - 2 * x);
}

/*
================
edgeFade

A letter's opacity from its centre's distance to the hiding edges.
================
*/
function edgeFade( centre: number, inner: UiRect, fades: EdgeFades ) {
	const left = fades.left ? (centre - inner[0]) / EDGE_FADE : 1;
	const right = fades.right ? (inner[0] + inner[2] - centre) / EDGE_FADE : 1;
	return Math.min( 1, Math.max( 0, Math.min( left, right ) ) );
}
