/*
===========================================================================

transient-banners.ts - places the top-centre notice lines for the HUD

The notice lines, below top or a duel's overlay when either is given. A
touch screen keeps them above the chat and the window at panelTop.

===========================================================================
*/
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { BANNER_GAP, drawNoticeBanners, type NoticeBanners } from "./notice-banners";

/*
================
TransientBannerPlace

Where the HUD's notice lines may start and end this frame: the caller's top
or panelTop, the duel overlay's bottom, the touch screen's top and its chat
strip.
================
*/
export interface TransientBannerPlace {
	readonly top: number | undefined;
	readonly panelTop: number;
	readonly overlayBottom: number | undefined;
	readonly compactTop: number | undefined;
	readonly chatStrip: number;
}

/*
================
drawTransientBanners

A duel's overlay pushes the lines below it; a touch screen keeps them above
the chat and the window. Returns the bottom of what drew.
================
*/
export function drawTransientBanners(
	frame: UiAuthoredFrame,
	banners: NoticeBanners,
	place: TransientBannerPlace
) {
	const occupied = place.overlayBottom;
	return drawNoticeBanners( frame, banners, {
		top: occupied ? Math.max( place.top ?? 0, occupied + BANNER_GAP ) : place.top,
		limit: place.compactTop !== undefined ?
			Math.min( place.panelTop, place.compactTop - place.chatStrip ) :
			Infinity
	} );
}
