/*
===========================================================================

bubble.ts - draws a tooltip or helper bubble

foundation/ui/helper-bubble.ts places the bubble and breaks its lines.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { tooltipColor } from "@/engine/foundation/ui/tooltip-rows";
import type { UiAuthoredFrame } from "../frame/frame-contract";

const STRONG = 2;

export interface Bubble {
	readonly paths: readonly string[];
	readonly quads: readonly UiQuad[];
	readonly lines: readonly {
		readonly value: string;
		readonly color: number;
		readonly strong?: boolean;
		readonly rect: UiRect;
	}[];
}

/*
================
drawBubble

Returns whether it drew: a bubble waits for its border. under, if any, is a
solid colour laid beneath the see-through fill, the bubble's first quad.
================
*/
export function drawBubble( frame: UiAuthoredFrame, bubble: Bubble, under?: UiQuad["color"] ): boolean {
	const { text, full, quads } = frame, [fill] = bubble.quads;
	frame.paths.push( ...bubble.paths );
	if ( !bubble.paths.every( path => frame.resources.has( path ) ) ) return false;
	if ( under && fill ) quads.push( { rect: fill.rect, color: under, texture: "", uv: [ 0, 0, 1, 1 ], clip: full } );
	quads.push( ...bubble.quads );
	for ( const { value, rect, color, strong } of bubble.lines ) {
		quads.push( ...text.quads( value, rect, full, tooltipColor( color ), { fontStyle: strong ? STRONG : 0 } ) );
	}
	return true;
}
