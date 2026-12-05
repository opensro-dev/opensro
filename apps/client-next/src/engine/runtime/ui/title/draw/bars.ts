/*
===========================================================================

bars.ts - the title's top and bottom bars

Every title screen sits between two black bands carrying the authored
bar art. 0x727720 scales the bars by width/1600 and height/1200; splitting
them into fixed-width halves left uncovered black regions at widescreen
aspect ratios.

Port-only, not native: narrower than 4:3 (a phone), the native stretch
squeezed the bars' art and the copyright line to a fraction of their
height's scale. There the bars keep one uniform scale and show their
centred window (the copyright sits centred), drawn through the
area-sampled path so the shrunk text stays sharp. 4:3 and wider keep the
native stretch exactly.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { fill, FULL_UV, image, SCREEN_BAR_WIDTH, type TitleFrame } from "./frame";

/*
================
drawBars
================
*/
export function drawBars( frame: TitleFrame ) {
	const { w, h, top, bottom } = frame;
	fill( frame, [ 0, 0, w, top ] );
	fill( frame, [ 0, bottom, w, h - bottom ] );
	const uv = barWindow( frame );
	drawBar( frame, frame.nodes?.GDR_STA_SCREENUP?.ddj?.publicPath, [ 0, 0, w, top ], uv );
	drawBar( frame, frame.nodes?.GDR_STA_SCREENDOWN?.ddj?.publicPath, [ 0, bottom, w, top ], uv );
}

/*
================
barWindow

The part of the bar art a narrow window shows: its centre, at the
height's scale. The whole art otherwise.
================
*/
function barWindow( frame: TitleFrame ): UiRect {
	if ( !frame.narrow ) return FULL_UV;
	const texels = frame.w / frame.scale;
	return [ (SCREEN_BAR_WIDTH - texels) / 2 / SCREEN_BAR_WIDTH, 0, texels / SCREEN_BAR_WIDTH, 1 ];
}

/*
================
drawBar
================
*/
function drawBar( frame: TitleFrame, path: string | undefined, rect: UiRect, uv: UiRect ) {
	if ( !path ) return;
	image( frame, path, rect, 1, uv );
	if ( !frame.narrow ) return;
	const last = frame.quads.length - 1;
	frame.quads[last] = { ...frame.quads[last]!, sampling: "nearest" };
}
