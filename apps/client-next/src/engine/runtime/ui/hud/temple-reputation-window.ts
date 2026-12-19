/*
===========================================================================

temple-reputation-window.ts - the Temple area Point window

Port-only, not native to v1.150 (#5994): the v1.696 client's
CNIFConfirmReputation window (res_ui/reputation.2dt) over the shard's
Egypt temple area-point feed. Under the later interface the authored
layout draws both CNIFConfirmReputationSlot rows; under the v1.150
interface a simple panel over the same feed and controls stands in.
The window asks nothing itself: opening the panel sends the 0x74DF
ask from ui.ts, and the worker's feed is drawn here.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { CloseControlId, UiFrame } from "../frame/frame-contract";
import type { TempleReputationArea, TempleReputationFeed } from "@/engine/contracts/temple-reputation";
import {
	templeCopy,
	templeEnteringText,
	templeGaugeRatio,
	templePeriodText,
	templeStateKey,
	templeTotalText,
	templeZoneText
} from "@/engine/foundation/gameplay/temple-reputation";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { resLayoutImagePath } from "@/engine/foundation/ui/res-layout";
import type { ResLayoutWindow } from "../res-layout/res-layout";
import type { V1696Windows } from "./v1696-windows";

// The panel name and the later layout root's title key; the name is also
// the feature-menu click route and the close control's panel name.
export const TEMPLE_REPUTATION_PANEL = "Temple area Point";
const TITLE_KEY = "UIIT_PAG_EGYPT_SHRINE_REPUTATION";

// reputation.2dt: the two CNIFConfirmReputationSlot roots, Anubis first.
const SLOT_KEYS = [ "4", "20" ] as const;
// The slot children: zone names 6, union caption 7, state 8, entering
// caption 9, entering stamp 10, AP caption 11, period line 12, gauge 14,
// Trader/Hunter total 18 and Robber total 19.
const SLOT_ZONE = "/6", SLOT_UNION = "/7", SLOT_STATE = "/8", SLOT_TIME = "/9";
const SLOT_ENTERING = "/10", SLOT_PERIOD_CAPTION = "/11", SLOT_PERIOD = "/12";
const SLOT_GAUGE = "/14", SLOT_HUNTER = "/18", SLOT_ROBBER = "/19";
// The two gauge arts the native slot init loads (client RVA 0xa564a4).
const GREEN_GAGE = "interface/ifcommon/com_green_grad_gage.ddj";
const ORANGE_GAGE = "interface/ifcommon/com_orange_grad_gage.ddj";
// The native two-sided gauge's green and orange fills.
const GREEN_TINT: readonly [number, number, number, number] = [ .2, .78, .25, 1 ];
const ORANGE_TINT: readonly [number, number, number, number] = [ .92, .56, .16, 1 ];
const WAITING_COLOR: readonly [number, number, number, number] = [ .8, .78, .7, 1 ];

// The v1.150 fallback panel: a simple framed window over the same rows.
const FALLBACK_WIDTH = 440, FALLBACK_HEIGHT = 350;
const FALLBACK_INSET = 16, FALLBACK_TOP = 46, FALLBACK_SECTION = 146;
const FALLBACK_LINE = 18, FALLBACK_BAR = 14;
const DARK = [ .06, .075, .065, 1 ] as const;

/*
================
TempleReputationPaint

The drawing primitives ui.ts lends the window (frame/frame.ts's own
functions), so this owner never reaches into the frame module.
================
*/
export interface TempleReputationPaint {
	beginWindow( frame: UiFrame ): readonly [number, number, number, number];
	endWindow( frame: UiFrame, mark: readonly [number, number, number, number] ): void;
	windowOrigin(
		frame: UiFrame,
		spec: { readonly name: string; readonly initial: UiRect; readonly id?: string; }
	): UiRect;
	windowBox(
		frame: UiFrame,
		spec: {
			readonly title: string;
			readonly x: number;
			readonly y: number;
			readonly width: number;
			readonly height: number;
		}
	): void;
	closeButton( frame: UiFrame, x: number, y: number, id: CloseControlId ): void;
	label(
		frame: UiFrame,
		spec: {
			readonly value: string;
			readonly x: number;
			readonly y: number;
			readonly color?: UiQuad["color"];
			readonly clip?: UiRect;
		}
	): void;
}

/*
================
TempleReputationInput

Everything the window reads: the later-layout owner, the localized copy
lookup, the latest feed and the UI's paint primitives.
================
*/
export interface TempleReputationInput {
	readonly windows: V1696Windows;
	readonly copy: ( key: string ) => string;
	readonly feed: TempleReputationFeed | null;
	readonly paint: TempleReputationPaint;
}

/*
================
TempleView

The per-frame draw context for one window instance.
================
*/
interface TempleView {
	readonly frame: UiFrame;
	readonly input: TempleReputationInput;
	readonly window: ResLayoutWindow;
	readonly rect: UiRect;
}

/*
================
areaAt

The feed's row for one slot in the window's order (Anubis then Haroeris).
================
*/
function areaAt( feed: TempleReputationFeed | null, index: number ): TempleReputationArea | null {
	if ( !feed ) return null;
	return index === 0 ? feed.anubis : feed.haroeris;
}

/*
================
placedRect

A control's screen rectangle inside the placed layout window.
================
*/
function placedRect( view: TempleView, key: string ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.rect[0] + r[0] - root[0], view.rect[1] + r[1] - root[1], r[2], r[3] ];
}

/*
================
bracket

The native slot init wraps its captions in "[ " and " ]".
================
*/
function bracket( copy: ( key: string ) => string, key: string ): string {
	return "[ " + templeCopy( copy, key ) + " ]";
}

/*
================
configureSlot

Arms one slot's statics with the row's words and hides its authored
single-colour gauge (painted by drawSlotGauge instead).
================
*/
function configureSlot( view: TempleView, index: number, slot: string ) {
	const win = view.window, input = view.input, area = areaAt( input.feed, index );
	win.setText( slot + SLOT_ZONE, templeZoneText( index as 0 | 1, input.copy ) );
	win.setText( slot + SLOT_UNION, bracket( input.copy, "UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION" ) );
	win.setText( slot + SLOT_TIME, bracket( input.copy, "UIIT_STT_EGYPT_SHRINE_ENTRANCE_TIME" ) );
	win.setText( slot + SLOT_PERIOD_CAPTION, bracket( input.copy, "UIIT_STT_EGYPT_SHRINE_REPUTATION_PERIOD" ) );
	win.hide( slot + SLOT_GAUGE );
	if ( !area ) {
		for ( const key of [ SLOT_STATE, SLOT_ENTERING, SLOT_PERIOD, SLOT_HUNTER, SLOT_ROBBER ] ) {
			win.setText( slot + key, "" );
		}
		return;
	}
	win.setText( slot + SLOT_STATE, templeCopy( input.copy, templeStateKey( area.state ) ) );
	win.setText( slot + SLOT_ENTERING, templeEnteringText( area ) );
	win.setText( slot + SLOT_PERIOD, templePeriodText( area ) );
	win.setText( slot + SLOT_HUNTER, templeTotalText( area.hunter ) );
	win.setText( slot + SLOT_ROBBER, templeTotalText( area.robber ) );
}

/*
================
gaugeSlice

One horizontal slice of a gauge art, clipped by the viewer's [from, to]
interval (in 0..1 of the gauge width).
================
*/
function gaugeSlice(
	frame: UiFrame,
	rect: UiRect,
	path: string,
	from: number,
	to: number,
	color: readonly [number, number, number, number]
) {
	if ( !(to > from) || !path ) return;
	frame.paths.push( path );
	if ( !frame.resources.has( path ) ) return;
	frame.quads.push( {
		rect: [ rect[0] + rect[2] * from, rect[1], rect[2] * (to - from), rect[3] ],
		texture: path,
		uv: [ from, 0, to, 1 ],
		color,
		clip: frame.full
	} );
}

/*
================
drawSlotGauge

CNIFBothSidesGauge: green (Trader/Hunter) left of the ratio, orange
(Robber) right, with the native equal-totals centre ratio.
================
*/
function drawSlotGauge( view: TempleView, index: number, slot: string ) {
	const area = areaAt( view.input.feed, index );
	if ( !area ) return;
	const rect = placedRect( view, slot + SLOT_GAUGE );
	const ratio = templeGaugeRatio( area );
	const images = view.input.windows.images();
	gaugeSlice( view.frame, rect, resLayoutImagePath( GREEN_GAGE, images ), 0, ratio, GREEN_TINT );
	gaugeSlice( view.frame, rect, resLayoutImagePath( ORANGE_GAGE, images ), ratio, 1, ORANGE_TINT );
}

/*
================
drawWaiting

The line a window shows while the shard has answered nothing (its
SRO_PHARAOH_TEMPLE switch off, or the answer still in flight).
================
*/
function drawWaiting( frame: UiFrame, rect: UiRect ) {
	frame.quads.push(
		...frame.text.quads(
			"Waiting for the shard's answer...",
			[
				rect[0] + FALLBACK_INSET,
				rect[1] + rect[3] / 2 - FALLBACK_LINE / 2,
				rect[2] - 2 * FALLBACK_INSET,
				FALLBACK_LINE
			],
			frame.full,
			WAITING_COLOR,
			{ hAlign: 1, vAlign: 1 }
		)
	);
}

/*
================
drawLater

The v1.696 layout window: both slots' statics, the split gauges, the
close control and the waiting line when no feed has landed.
================
*/
function drawLater( frame: UiFrame, input: TempleReputationInput, window: ResLayoutWindow ) {
	const rect = input.windows.place( frame, "v1696-temple-reputation", window.layout );
	const view: TempleView = { frame, input, window, rect };
	for ( const [index, slot] of SLOT_KEYS.entries() ) configureSlot( view, index, slot );
	window.draw( frame, rect[0], rect[1] );
	for ( const [index, slot] of SLOT_KEYS.entries() ) drawSlotGauge( view, index, slot );
	if ( !input.feed ) drawWaiting( frame, rect );
	input.paint.closeButton( frame, rect[0] + rect[2] - 26, rect[1] + 10, panelCloseId( TEMPLE_REPUTATION_PANEL ) );
}

/*
================
fallbackArea

Draws one fallback row's lines and split bar.
================
*/
function fallbackArea(
	frame: UiFrame,
	input: TempleReputationInput,
	index: number,
	x: number,
	y: number,
	width: number
) {
	const area = areaAt( input.feed, index );
	input.paint.label( frame, { value: templeZoneText( index as 0 | 1, input.copy ), x: x + FALLBACK_INSET, y } );
	if ( !area ) return;
	const state = templeCopy( input.copy, templeStateKey( area.state ) );
	const lines = [
		templeCopy( input.copy, "UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION" ) + ": " + state,
		templeCopy( input.copy, "UIIT_STT_EGYPT_SHRINE_ENTRANCE_TIME" ) + ": " + templeEnteringText( area ),
		templeCopy( input.copy, "UIIT_STT_EGYPT_SHRINE_REPUTATION_PERIOD" ) + ": " + templePeriodText( area ),
		"Hunter Guild " + templeTotalText( area.hunter ) + "   Thief Guild " + templeTotalText( area.robber )
	];
	for ( const [line, value] of lines.entries() ) {
		input.paint.label( frame, {
			value,
			x: x + FALLBACK_INSET,
			y: y + FALLBACK_LINE * (line + 1),
			color: frame.white
		} );
	}
	const bar: UiRect = [
		x + FALLBACK_INSET,
		y + FALLBACK_LINE * lines.length + FALLBACK_BAR + 4,
		width - 2 * FALLBACK_INSET,
		FALLBACK_BAR
	];
	const ratio = templeGaugeRatio( area );
	frame.quads.push(
		{
			rect: [ bar[0], bar[1], bar[2] * ratio, bar[3] ],
			color: GREEN_TINT,
			texture: "",
			uv: [ 0, 0, 1, 1 ],
			clip: frame.full
		},
		{
			rect: [ bar[0] + bar[2] * ratio, bar[1], bar[2] * (1 - ratio), bar[3] ],
			color: ORANGE_TINT,
			texture: "",
			uv: [ 0, 0, 1, 1 ],
			clip: frame.full
		}
	);
}

/*
================
drawLegacy

The v1.150 interface fallback: a framed port window over the same feed,
using the native slot words and the same close control id.
================
*/
function drawLegacy( frame: UiFrame, input: TempleReputationInput ) {
	const [x, y] = input.paint.windowOrigin( frame, {
		name: TEMPLE_REPUTATION_PANEL,
		initial: [
			Math.max( 0, Math.floor( (frame.w - FALLBACK_WIDTH) / 2 ) ),
			Math.max( 0, Math.floor( (frame.h - FALLBACK_HEIGHT) / 2 ) ),
			FALLBACK_WIDTH,
			FALLBACK_HEIGHT
		],
		id: "window-drag:v1696-temple-reputation"
	} );
	input.paint.windowBox( frame, {
		title: templeCopy( input.copy, TITLE_KEY ),
		x,
		y,
		width: FALLBACK_WIDTH,
		height: FALLBACK_HEIGHT
	} );
	input.paint.closeButton( frame, x + FALLBACK_WIDTH - 26, y + 10, panelCloseId( TEMPLE_REPUTATION_PANEL ) );
	frame.quads.push( {
		rect: [ x + 8, y + 34, FALLBACK_WIDTH - 16, FALLBACK_HEIGHT - 42 ],
		color: DARK,
		texture: "",
		uv: [ 0, 0, 1, 1 ],
		clip: frame.full
	} );
	if ( !input.feed ) {
		drawWaiting( frame, [ x, y, FALLBACK_WIDTH, FALLBACK_HEIGHT ] );
		return;
	}
	for ( const index of [ 0, 1 ] ) {
		fallbackArea( frame, input, index, x, y + FALLBACK_TOP + index * FALLBACK_SECTION, FALLBACK_WIDTH );
	}
}

/*
================
drawTempleReputationPanel

Draws the Temple area Point window under the current interface: the
later authored layout while the v1.696 skin is on and its layout has
decoded, otherwise the v1.150 fallback. Admission wraps the whole draw.
================
*/
export function drawTempleReputationPanel( frame: UiFrame, input: TempleReputationInput ): void {
	const mark = input.paint.beginWindow( frame );
	const window = input.windows.enabled() ? input.windows.window( "reputation" ) : null;
	if ( window ) drawLater( frame, input, window );
	else drawLegacy( frame, input );
	input.paint.endWindow( frame, mark );
}
