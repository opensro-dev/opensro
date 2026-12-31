/*
===========================================================================

draw.ts - the leaf primitives every frame painter shares

A rectangle quad, an image that names its path for loading and draws once
resident, and a picture stretched between its ends. They read only the frame's arrays and resources, so both
frame.ts and its other internals (item-slot.ts) draw through them. An
internal of frame.ts, which re-exports it.

===========================================================================
*/
import type { UiRect, UiQuad } from "@/engine/contracts/ui";
import type { UiFrame } from "./frame-contract";

/*
================
rect
================
*/
export function rect(
	frame: UiFrame,
	{ r, color, textureId = "", uv = [ 0, 0, 1, 1 ], clip = frame.full }: {
		r: UiRect;
		color: UiQuad["color"];
		textureId?: string;
		uv?: UiRect;
		clip?: UiRect;
	}
) {
	const quads = frame.quads;
	if ( r[2] > 0 && r[3] > 0 ) quads.push( { rect: r, color, texture: textureId, uv, clip } );
}

/*
================
image
================
*/
export function image(
	frame: UiFrame,
	{ r, path, color = frame.white, uv = [ 0, 0, 1, 1 ], clip = frame.full }: {
		r: UiRect;
		path: string;
		color?: UiQuad["color"];
		uv?: UiRect;
		clip?: UiRect;
	}
) {
	const paths = frame.paths, resources = frame.resources;
	paths.push( path );
	if ( resources.has( path ) ) rect( frame, { r: r, color: color, textureId: path, uv: uv, clip: clip } );
}

/*
================
stretchedRect

A picture drawn at another width than its own: the ends keep their shape and
only the middle stretches, so its rim and rivets stay sharp. A picture whose
size is not known yet, or is the asked one, draws whole.
================
*/
export function stretchedRect( frame: UiFrame, r: UiRect, textureId: string, end: number ) {
	const own = frame.resources.size( textureId )?.[0], color = frame.white;
	if ( !own || own === r[2] ) return rect( frame, { r, color, textureId } );
	const [x, y, width, height] = r, cap = Math.min( end, width / 2, own / 2 ), edge = cap / own;
	rect( frame, { r: [ x, y, cap, height ], color, textureId, uv: [ 0, 0, edge, 1 ] } );
	rect( frame, { r: [ x + cap, y, width - 2 * cap, height ], color, textureId, uv: [ edge, 0, 1 - 2 * edge, 1 ] } );
	rect( frame, { r: [ x + width - cap, y, cap, height ], color, textureId, uv: [ 1 - edge, 0, edge, 1 ] } );
}
