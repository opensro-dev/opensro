/*
===========================================================================

window-box.ts - the frame and optional body shared by HUD windows

Programmatic windows opt into the same tiled body as a native CIFNormalTile.
Windows that supply their own body leave the tile out.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

const BODY_ART = "Media/interface/ifcommon/bg_tile/com_bg_tile_b.ddj";

/*
================
portWindowTile

Resolve the common body through the same image path as authored windows.
================
*/
export function portWindowTile(): string {
	return nativeImage( BODY_ART );
}

/*
================
WindowBoxSpec

The outer rectangle includes the title. The frame draws the tile below it.
================
*/
export interface WindowBoxSpec {
	readonly title: string;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly tile?: string;
}

/*
================
tiledWindow

Build the same frame request for each programmatic window with a tiled body.
================
*/
export function tiledWindow( title: string, x: number, y: number, width: number, height: number ): WindowBoxSpec {
	return { title, x, y, width, height, tile: portWindowTile() };
}
