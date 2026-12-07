/*
===========================================================================

frame-ring.ts - the eight-part window frame (CIFFrame's ring)

A native frame is eight images around a rect: four corners at natural
size, then the top, bottom, left and right strips tiled between them
(6F6740). This file names the parts, resolves a frame's published images
from its game path, and lays the ring's quads. The frame never fills the
interior; the caller draws the body.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

// A game image path's own extension, before nativeImage maps it to its published file.
const NATIVE_IMAGE_SUFFIX = ".ddj";
// The ring has one image per corner and per side.
const FRAME_PART_COUNT = 8;

/*
================
frameParts

The part names, in the order frameRing reads paths and sizes.
================
*/
export function frameParts() {
	return [
		"left_up",
		"right_up",
		"right_down",
		"left_down",
		"left_side",
		"mid_up",
		"right_side",
		"mid_down"
	] as const;
}

/*
================
nativeFrameParts

The published images of a frame named by its game path prefix
("Media/interface/frame/mframe_wnd_"), in frameParts() order. A game
path goes through nativeImage; nativeImageFile takes a published URL
stem, and fed a game path it named files that never load, so every
size was unknown and frameRing dropped the whole ring (the M window).
================
*/
export function nativeFrameParts( gamePrefix: string ): readonly string[] {
	return frameParts().map( part => nativeImage( gamePrefix + part + NATIVE_IMAGE_SUFFIX ) );
}

/*
================
frameRing

6F6740: natural-size corners, then top/bottom/left/right tiled strips.
Partial tiles clip UVs. With any part's size unknown (still loading or
absent) the ring is not drawn at all, never drawn in part.
================
*/
export function frameRing(
	rect: UiRect,
	paths: readonly string[],
	sizes: readonly (readonly [number, number] | undefined)[],
	clip: UiRect
): UiQuad[] {
	const [x, y, w, h] = rect, out: UiQuad[] = [];
	if ( sizes.length !== FRAME_PART_COUNT || sizes.some( s => !s ) ) return out;
	const s = sizes.map( v => v! );
	if ( s.some( v => !v.every( n => Number.isFinite( n ) && n > 0 ) ) ) throw Error( "Invalid frame sprite extent" );
	function piece( i: number, px: number, py: number, width: number, height: number ) {
		if ( width <= 0 || height <= 0 ) return;
		out.push( {
			rect: [ x + px, y + py, width, height ],
			texture: paths[i]!,
			uv: [ 0, 0, width / s[i]![0], height / s[i]![1] ],
			color: [ 1, 1, 1, 1 ],
			clip
		} );
	}
	piece( 0, 0, 0, ...s[0]! );
	piece( 1, w - s[1]![0], 0, ...s[1]! );
	piece( 2, w - s[2]![0], h - s[2]![1], ...s[2]! );
	piece( 3, 0, h - s[3]![1], ...s[3]! );
	function horizontal( i: number, left: number, right: number, py: number ) {
		const end = w - right;
		for ( let px = left; px < end; px += s[i]![0] ) piece( i, px, py, Math.min( s[i]![0], end - px ), s[i]![1] );
	}
	function vertical( i: number, top: number, bottom: number, px: number ) {
		const end = h - bottom;
		for ( let py = top; py < end; py += s[i]![1] ) piece( i, px, py, s[i]![0], Math.min( s[i]![1], end - py ) );
	}
	horizontal( 5, s[0]![0], s[1]![0], 0 );
	horizontal( 7, s[3]![0], s[2]![0], h - s[7]![1] );
	vertical( 4, s[0]![1], s[3]![1], 0 );
	vertical( 6, s[1]![1], s[2]![1], w - s[6]![0] );
	return out;
}
