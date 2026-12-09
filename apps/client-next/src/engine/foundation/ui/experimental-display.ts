/*
===========================================================================

experimental-display.ts - the render scale and UI size preferences

Port-only, not native. The scene's render scale (100 is the native full
resolution), the phone cap that lowers it on a small coarse-pointer
screen (#1806), and the UI size slider's stops (100 is the native 1:1
interface). Every rule here reads a preference; none stores one.

===========================================================================
*/
import type { ExperimentalOptions } from "./experimental-options";
import type { ExperimentalVideo } from "./experimental-slices";

// The render scales, in percent: full resolution, then the reduced steps.
export const DEFAULT_RENDER_SCALE = 100;
const REDUCED_RENDER_SCALE = 75;
const HALF_RENDER_SCALE = 50;
// A scale in percent, squared: the share of a backing store's pixels.
const PERCENT_SQUARED = 10000;
// #1806: the scene's backing-store budget on a phone. An iPhone at device
// pixel ratio 3 drew 2250 x 1206 (2.7 MP) and spiked past 100 ms about 670
// times in 93 s; 1 MP puts that screen at render scale 50.
export const PHONE_SCENE_PIXEL_BUDGET = 1_000_000;
// The longest short screen side, in CSS pixels, a phone has. Tablets start
// at 600 (a small Android tablet) and keep full resolution.
export const PHONE_SHORT_SIDE_MAX = 500;
// The UI size slider's stops: 100 is the native 1:1 interface, 50 and 200
// its ends, in steps of 5.
export const UI_SCALE_DEFAULT = 100;
export const UI_SCALE_MIN = 50;
export const UI_SCALE_MAX = 200;
export const UI_SCALE_STEP = 5;
// The media query that reads the primary pointer's class.
const COARSE_POINTER_QUERY = "(pointer: coarse)";

/*
================
RenderScale

Port-only, not native. 100 preserves full-resolution scene rendering.
================
*/
export type RenderScale = typeof DEFAULT_RENDER_SCALE | typeof REDUCED_RENDER_SCALE | typeof HALF_RENDER_SCALE;

/*
================
renderScales
================
*/
export function renderScales(): readonly RenderScale[] {
	return [ DEFAULT_RENDER_SCALE, REDUCED_RENDER_SCALE, HALF_RENDER_SCALE ];
}

/*
================
renderScaleOf

A stored render scale, or full resolution when it is missing or invalid:
legacy Video settings cannot enable scaling.
================
*/
export function renderScaleOf( value: unknown ): RenderScale {
	return value === REDUCED_RENDER_SCALE || value === HALF_RENDER_SCALE ? value : DEFAULT_RENDER_SCALE;
}

/*
================
DisplayClass

What the platform reports about the display: whether the primary pointer is
coarse (a finger) and the screen's short side in CSS pixels.
================
*/
export interface DisplayClass {
	readonly coarsePointer: boolean;
	readonly shortSide: number;
}

/*
================
phoneDisplay

A phone is a coarse pointer on a small screen. A touch laptop has a fine
primary pointer and a tablet a longer short side, so both keep the
desktop rule.
================
*/
export function phoneDisplay( display: DisplayClass ): boolean {
	return display.coarsePointer && display.shortSide > 0 && display.shortSide <= PHONE_SHORT_SIDE_MAX;
}

/*
================
browserDisplayClass

What this window reports about its display, read once per call: the primary
pointer's coarseness and the screen's short side in CSS pixels. This is the
one reader of the pointer class - the renderer and the UI runtime both call
it. A host without matchMedia reads as a fine pointer, so layout keeps the
desktop rule; a test that wants the touch layout stubs a coarse matchMedia
before the UI is created, instead of relying on a production default.
================
*/
export function browserDisplayClass(): DisplayClass {
	const query = globalThis.matchMedia?.( COARSE_POINTER_QUERY ),
		screen = globalThis.screen,
		width = screen?.width ?? 0,
		height = screen?.height ?? 0;
	return { coarsePointer: query ? query.matches : false, shortSide: Math.min( width, height ) };
}

/*
================
sceneRenderScale

The render scale the scene is drawn at this frame. Only the phone cap
changes the saved scale, and only while that scale is the default 100:
the largest scale whose backing store fits the budget, else the smallest.
================
*/
export function sceneRenderScale(
	video: Pick<ExperimentalVideo, "renderScale" | "phoneRenderCap">,
	viewport: { readonly width: number; readonly height: number; },
	phone: boolean
): RenderScale {
	if ( !phone || !video.phoneRenderCap || video.renderScale !== DEFAULT_RENDER_SCALE ) return video.renderScale;
	const scales = renderScales(), pixels = viewport.width * viewport.height;
	for ( const scale of scales ) {
		if ( pixels * scale * scale / PERCENT_SQUARED <= PHONE_SCENE_PIXEL_BUDGET ) return scale;
	}
	return scales[scales.length - 1]!;
}

/*
================
uiScaleStop

A UI size as a slider stop: a finite number inside the slider's range
snapped to a step, else undefined, so each caller decides what an invalid
value means (a stored preference restores the native 100; a UI selection
leaves the draft intact).
================
*/
export function uiScaleStop( value: unknown ): number | undefined {
	if ( typeof value !== "number" || !Number.isFinite( value ) ) return undefined;
	if ( value < UI_SCALE_MIN || value > UI_SCALE_MAX ) return undefined;
	return Math.round( value / UI_SCALE_STEP ) * UI_SCALE_STEP;
}

/*
================
uiScaleFactor

The multiple of the native UI size the preference asks the platform's
display scale for. Exactly 1 at the native 100.
================
*/
export function uiScaleFactor( options: ExperimentalOptions ): number {
	return options.uiScale / UI_SCALE_DEFAULT;
}
