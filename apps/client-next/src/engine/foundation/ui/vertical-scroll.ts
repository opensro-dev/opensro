/*
===========================================================================

vertical-scroll.ts - a .2dt vertical scroll's pieces for the op-list windows

The Battle Arena and Collection Book views draw their CNIFVerticalScroll
controls (.2dt type 13) as plain ops: a track, a thumb and two arrows,
the same pieces the chat's bar draws (chat-scrollbar.ts). The geometry
lives here, in foundation, because each view is owned by the HUD and may
not import the other.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

// Every piece is one 16-pixel square; the track runs the thumb's travel
// plus one piece.
export const SCROLL_PIECE = 16;
// The pieces' archive paths (Media.pk2), the chat bar's own art. The chat
// bar names its buttons' hover and press faces from these.
export const SCROLL_FILES = {
	track: "Media/interface/ifcommon/com_scroll_bar.ddj",
	thumb: "Media/interface/ifcommon/com_scroll_button.ddj",
	up: "Media/interface/chattingwnd/chat_arrow_up.ddj",
	down: "Media/interface/chattingwnd/chat_arrow_down.ddj"
} as const;

/*
================
verticalScrollArt

The four pieces' public texture paths.
================
*/
export function verticalScrollArt() {
	return {
		track: nativeImage( SCROLL_FILES.track ),
		thumb: nativeImage( SCROLL_FILES.thumb ),
		up: nativeImage( SCROLL_FILES.up ),
		down: nativeImage( SCROLL_FILES.down )
	};
}

/*
================
verticalScrollPieces

One vertical scroll's pieces: x, y and the thumb's travel give the
track, the thumb at the first shown row of lastTop, and the arrows just
above and below the travel.
================
*/
export function verticalScrollPieces( bar: readonly [number, number, number], top: number, lastTop: number ) {
	const [x, y, travel] = bar;
	const offset = lastTop ? Math.trunc( top * travel / lastTop ) : 0;
	return {
		track: [ x, y, SCROLL_PIECE, travel + SCROLL_PIECE ] as UiRect,
		thumb: [ x, y + offset, SCROLL_PIECE, SCROLL_PIECE ] as UiRect,
		up: [ x, y - SCROLL_PIECE, SCROLL_PIECE, SCROLL_PIECE ] as UiRect,
		down: [ x, y + travel + SCROLL_PIECE, SCROLL_PIECE, SCROLL_PIECE ] as UiRect
	};
}

/*
================
verticalScrollIds

The three control ids one vertical scroll binds under its prefix: the
up and down arrows and the drag handle.
================
*/
export function verticalScrollIds( id: string ) {
	return { up: id + "-up", down: id + "-down", thumb: id + "-thumb" };
}

/*
================
restingScrollOps

A vertical scroll with nothing to scroll, as image ops: the track, the
thumb at the top and both arrows.
================
*/
export function restingScrollOps( bar: readonly [number, number, number] ) {
	const rects = verticalScrollPieces( bar, 0, 0 ), art = verticalScrollArt();
	return [
		{ kind: "image" as const, path: art.track, rect: rects.track },
		{ kind: "image" as const, path: art.thumb, rect: rects.thumb },
		{ kind: "image" as const, path: art.up, rect: rects.up },
		{ kind: "image" as const, path: art.down, rect: rects.down }
	];
}
